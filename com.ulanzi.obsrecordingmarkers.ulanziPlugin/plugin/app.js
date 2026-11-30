import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import UlanziApi, { Utils } from '../plugin-common-node/index.js';
import { translate, normalizeLanguage } from './i18n.js';
import { ObsClient, OBS_DEFAULT_HOST, OBS_DEFAULT_PORT, resolveRecordingTime } from './obs-client.js';
import { SessionManager } from './sessions.js';
import { MarkerStore, resolveOutputFolder, sanitizeLabel } from './marker-store.js';

export const PLUGIN_UUID = 'com.ulanzi.ulanzistudio.obsrecordingmarkers';
export const ACTION_UUID = 'com.ulanzi.ulanzistudio.obsrecordingmarkers.mark';

export const DEFAULT_DEBOUNCE_MS = 200;
export const DEFAULT_FEEDBACK_MS = 2500;

/**
 * Silences SDK debug logging so OBS passwords and settings are never written to logs.
 */
export function silenceSdkLogging(apiProto = UlanziApi.prototype) {
  Utils.log = () => {};
  Utils.warn = () => {};
  if (apiProto && typeof apiProto.send === 'function' && !apiProto.__silentSendPatched) {
    apiProto.send = function silentSend(cmd, params) {
      if (this.websocket && this.websocket.readyState === 1) {
        this.websocket.send(
          JSON.stringify({
            cmd,
            uuid: this.uuid,
            key: this.key,
            actionid: this.actionid,
            ...params
          })
        );
      }
    };
    apiProto.__silentSendPatched = true;
  }
}

export function normalizeSettings(raw = {}) {
  const language = normalizeLanguage(raw.language);
  const host = String(raw.host || OBS_DEFAULT_HOST).trim() || OBS_DEFAULT_HOST;
  const parsedPort = Number(raw.port);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
    ? parsedPort
    : OBS_DEFAULT_PORT;
  const password = String(raw.password ?? '');
  const label = typeof raw.label === 'string' ? raw.label.trim() : '';
  const outputFolder = typeof raw.outputFolder === 'string' ? raw.outputFolder.trim() : '';

  return {
    language,
    host,
    port,
    password,
    label,
    outputFolder
  };
}

export function openFolderInOs(folderPath) {
  return new Promise((resolve, reject) => {
    let command;
    let args;
    if (process.platform === 'win32') {
      command = 'explorer.exe';
      args = [folderPath];
    } else if (process.platform === 'darwin') {
      command = 'open';
      args = [folderPath];
    } else {
      command = 'xdg-open';
      args = [folderPath];
    }
    try {
      const child = spawn(command, args, { detached: true, stdio: 'ignore' });
      child.on('error', reject);
      child.unref();
      resolve();
    } catch (err) {
      reject(err);
    }
  });
}

export class MarkerPluginApp {
  constructor(options = {}) {
    this.api = options.api || new UlanziApi();
    this.store = options.store || new MarkerStore();
    this.ObsClientClass = options.ObsClientClass || ObsClient;
    this.obsOptions = options.obsOptions || {};
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.feedbackMs = options.feedbackMs ?? DEFAULT_FEEDBACK_MS;
    this.openFolderFn = options.openFolderFn || openFolderInOs;

    // context -> { config, active, targetKey, obsKey, feedbackTimer, lastRunAt, lastJsonlPath, lastError }
    this.instances = new Map();
    // obsKey (host:port\0password) -> { client, refCount, clickQueue }
    this.connections = new Map();
    // targetKey (host:port) -> SessionManager
    this.sessions = new Map();
  }

  start() {
    silenceSdkLogging();
    this.api.onAdd((msg) => this.configure(msg));
    this.api.onParamFromApp((msg) => this.configure(msg));
    this.api.onParamFromPlugin((msg) => this.configure(msg));
    this.api.onSetActive((msg) => this.handleSetActive(msg));
    this.api.onClear((msg) => this.handleClear(msg));
    this.api.onRun((msg) => { void this.handleRun(msg); });
    this.api.onSendToPlugin((msg) => { void this.handleSendToPlugin(msg); });
    this.api.connect(PLUGIN_UUID);
  }

  getTargetKey(config) {
    return `${config.host}:${config.port}`;
  }

  getObsKey(config) {
    return `${config.host}:${config.port}\0${config.password}`;
  }

  getOrCreateSessionManager(targetKey) {
    let manager = this.sessions.get(targetKey);
    if (!manager) {
      manager = new SessionManager(targetKey);
      this.sessions.set(targetKey, manager);
    }
    return manager;
  }

  acquireConnection(config) {
    const obsKey = this.getObsKey(config);
    const targetKey = this.getTargetKey(config);
    const sessionManager = this.getOrCreateSessionManager(targetKey);

    let entry = this.connections.get(obsKey);
    if (entry) {
      entry.refCount += 1;
      return entry;
    }

    const client = new this.ObsClientClass(
      { host: config.host, port: config.port, password: config.password },
      this.obsOptions
    );

    entry = {
      obsKey,
      targetKey,
      client,
      sessionManager,
      refCount: 1,
      clickQueue: Promise.resolve()
    };

    client.on('phase', (phase) => {
      if (phase === 'ready') {
        void this.syncInitialRecordState(entry);
      } else if (phase === 'offline' || phase === 'auth' || phase === 'error') {
        const closed = sessionManager.handleDisconnected();
        if (closed) {
          void this.store.finalizeSession({ session: closed, language: this.getLanguageForTarget(targetKey) });
        }
      }
      this.refreshTargetKeys(targetKey);
    });

    client.on('recordStateChanged', (eventData) => {
      const result = sessionManager.handleRecordStateChanged(eventData);
      if (result.closedSession) {
        void this.store.finalizeSession({
          session: result.closedSession,
          language: this.getLanguageForTarget(targetKey)
        });
      }
      this.refreshTargetKeys(targetKey);
    });

    client.on('recordFileChanged', (eventData) => {
      const result = sessionManager.handleRecordFileChanged(eventData);
      if (result) {
        void this.store.recordFileSplit({
          session: result.session,
          split: result.split,
          language: this.getLanguageForTarget(targetKey)
        });
      }
    });

    this.connections.set(obsKey, entry);
    return entry;
  }

  releaseConnection(obsKey) {
    const entry = this.connections.get(obsKey);
    if (!entry) return;
    entry.refCount -= 1;
    if (entry.refCount <= 0) {
      entry.client.stop();
      this.connections.delete(obsKey);
    }
  }

  async syncInitialRecordState(entry) {
    try {
      const status = await entry.client.getRecordStatus();
      if (status?.outputActive) {
        entry.sessionManager.ensureActiveSession();
      }
      this.refreshTargetKeys(entry.targetKey);
    } catch {
      // Ignore transient initial sync errors; clicks will query fresh status.
    }
  }

  getLanguageForTarget(targetKey) {
    for (const inst of this.instances.values()) {
      if (inst.targetKey === targetKey) return inst.config.language;
    }
    return 'en';
  }

  configure(message) {
    if (!message?.context) return;
    const context = message.context;
    const previous = this.instances.get(context);
    const mergedRaw = { ...(previous?.config || {}), ...(message.param || {}) };
    const config = normalizeSettings(mergedRaw);
    const targetKey = this.getTargetKey(config);
    const obsKey = this.getObsKey(config);

    if (previous && previous.obsKey !== obsKey) {
      this.releaseConnection(previous.obsKey);
    }

    const conn = (!previous || previous.obsKey !== obsKey)
      ? this.acquireConnection(config)
      : this.connections.get(obsKey);

    const instance = {
      context,
      config,
      targetKey,
      obsKey,
      active: previous?.active ?? true,
      feedbackTimer: previous?.feedbackTimer ?? null,
      lastRunAt: previous?.lastRunAt ?? 0,
      lastJsonlPath: previous?.lastJsonlPath ?? null,
      lastError: null
    };

    this.instances.set(context, instance);
    if (instance.active && !instance.feedbackTimer) {
      this.renderNormalKey(instance, conn);
    }
  }

  handleSetActive(message) {
    if (!message?.context) return;
    const instance = this.instances.get(message.context);
    if (!instance) {
      if (message.active) this.configure(message);
      return;
    }
    instance.active = Boolean(message.active);
    if (instance.active && !instance.feedbackTimer) {
      const conn = this.connections.get(instance.obsKey);
      this.renderNormalKey(instance, conn);
    }
  }

  handleClear(message) {
    const items = Array.isArray(message?.param) ? message.param : [];
    for (const item of items) {
      const instance = this.instances.get(item.context);
      if (!instance) continue;
      if (instance.feedbackTimer) {
        clearTimeout(instance.feedbackTimer);
        instance.feedbackTimer = null;
      }
      this.releaseConnection(instance.obsKey);
      this.instances.delete(item.context);
    }
  }

  refreshTargetKeys(targetKey) {
    for (const instance of this.instances.values()) {
      if (instance.targetKey === targetKey && instance.active && !instance.feedbackTimer) {
        const conn = this.connections.get(instance.obsKey);
        this.renderNormalKey(instance, conn);
      }
    }
  }

  getDisplayLabel(config) {
    return sanitizeLabel(config.label, translate(config.language, 'defaultLabel'));
  }

  renderNormalKey(instance, conn) {
    if (!instance.active) return;
    const label = this.getDisplayLabel(instance.config);
    const count = conn?.sessionManager?.getActiveSession()?.markerCount || 0;
    const text = count > 0 ? `${label}\n(${count})` : label;
    this.api.setStateIcon(instance.context, 0, text);
  }

  showKeyFeedback(instance, stateIndex, text, isAlert = false) {
    if (instance.feedbackTimer) {
      clearTimeout(instance.feedbackTimer);
      instance.feedbackTimer = null;
    }
    if (instance.active) {
      this.api.setStateIcon(instance.context, stateIndex, text);
      if (isAlert && typeof this.api.showAlert === 'function') {
        this.api.showAlert(instance.context);
      }
    }
    instance.feedbackTimer = setTimeout(() => {
      instance.feedbackTimer = null;
      const current = this.instances.get(instance.context);
      if (current && current.active) {
        const conn = this.connections.get(current.obsKey);
        this.renderNormalKey(current, conn);
      }
    }, this.feedbackMs);
  }

  handleRun(message) {
    if (!message?.context) return Promise.resolve({ ok: false, reason: 'no_context' });
    const instance = this.instances.get(message.context);
    if (!instance) return Promise.resolve({ ok: false, reason: 'unknown_context' });

    const now = Date.now();
    if (this.debounceMs > 0 && now - instance.lastRunAt < this.debounceMs) {
      return Promise.resolve({ ok: false, reason: 'debounced' });
    }
    instance.lastRunAt = now;

    const conn = this.connections.get(instance.obsKey);
    if (!conn) return Promise.resolve({ ok: false, reason: 'no_connection' });

    const markerId = crypto.randomUUID();
    const task = () => this.executeMark(instance, conn, markerId);
    conn.clickQueue = conn.clickQueue.then(task, task);
    return conn.clickQueue;
  }

  async executeMark(instance, conn, markerId) {
    const lang = instance.config.language;
    const t = (key) => translate(lang, key);
    const clickedAt = new Date().toISOString();
    const generationBefore = conn.sessionManager.getGeneration();

    let status;
    try {
      status = await conn.client.getRecordStatus();
    } catch (err) {
      const phase = err.phase || conn.client.phase;
      const errorText = phase === 'auth'
        ? t('keyAuthError')
        : (err.code === 'TIMEOUT' ? t('keyObsError') : t('keyOffline'));
      instance.lastError = errorText;
      this.showKeyFeedback(instance, 2, errorText, true);
      return { ok: false, reason: 'obs_error', error: err };
    }

    if (!status || !status.outputActive) {
      instance.lastError = t('keyNotRecording');
      this.showKeyFeedback(instance, 2, t('keyNotRecording'), true);
      return { ok: false, reason: 'not_recording' };
    }

    if (conn.sessionManager.getGeneration() !== generationBefore) {
      instance.lastError = t('keyStaleSession');
      this.showKeyFeedback(instance, 2, t('keyStaleSession'), true);
      return { ok: false, reason: 'stale_session' };
    }

    const resolvedTime = resolveRecordingTime(status);
    if (!resolvedTime) {
      instance.lastError = t('keyObsError');
      this.showKeyFeedback(instance, 2, t('keyObsError'), true);
      return { ok: false, reason: 'invalid_time' };
    }

    const session = conn.sessionManager.ensureActiveSession(clickedAt);

    let saveResult;
    try {
      saveResult = await this.store.recordMarker({
        outputFolder: instance.config.outputFolder,
        session,
        markerId,
        label: this.getDisplayLabel(instance.config),
        timeMs: resolvedTime.timeMs,
        timecode: resolvedTime.timecode,
        paused: Boolean(status.outputPaused),
        clickedAt,
        language: lang
      });
    } catch (err) {
      instance.lastError = err.message || t('keySaveError');
      this.showKeyFeedback(instance, 2, t('keySaveError'), true);
      return { ok: false, reason: 'save_error', error: err };
    }

    instance.lastFilePath = saveResult.txtPath;
    instance.lastError = null;
    this.showKeyFeedback(instance, 1, `${t('keySaved')}\n${resolvedTime.shortTime}`, false);
    this.refreshTargetKeys(instance.targetKey);
    return { ok: true, ...saveResult };
  }

  async handleSendToPlugin(message) {
    if (!message?.context || !message?.payload) return;
    const instance = this.instances.get(message.context);
    const payload = message.payload;

    if (payload.action === 'getStatus') {
      const config = instance?.config || normalizeSettings(payload.settings || {});
      const conn = instance ? this.connections.get(instance.obsKey) : null;
      let effectiveFolder = '';
      try {
        effectiveFolder = resolveOutputFolder(config.outputFolder);
      } catch {
        effectiveFolder = '';
      }
      const activeSession = conn?.sessionManager?.getActiveSession() || null;
      this.api.sendToPropertyInspector(
        {
          action: 'status',
          phase: conn?.client?.phase || 'offline',
          effectiveFolder,
          markerCount: activeSession?.markerCount || 0,
          activeSessionId: activeSession?.sessionId || null,
          lastJsonlPath: instance?.lastJsonlPath || activeSession?.jsonlPath || null,
          lastError: instance?.lastError || null
        },
        message.context
      );
      return;
    }

    if (payload.action === 'openOutputFolder') {
      const config = instance?.config || normalizeSettings(payload.settings || {});
      try {
        const folder = resolveOutputFolder(payload.outputFolder ?? config.outputFolder);
        await fs.mkdir(folder, { recursive: true });
        await this.openFolderFn(folder);
        this.api.sendToPropertyInspector(
          { action: 'openFolderResult', ok: true, effectiveFolder: folder },
          message.context
        );
      } catch (err) {
        this.api.sendToPropertyInspector(
          { action: 'openFolderResult', ok: false, error: err.message },
          message.context
        );
      }
      return;
    }

    if (payload.action === 'regenerateMarkdown') {
      const jsonlPath = payload.jsonlPath || instance?.lastJsonlPath;
      const lang = instance?.config?.language || 'en';
      if (!jsonlPath) {
        this.api.sendToPropertyInspector(
          { action: 'regenerateResult', ok: false, error: 'No session file available' },
          message.context
        );
        return;
      }
      try {
        const res = await this.store.regenerateMarkdown(jsonlPath, lang);
        this.api.sendToPropertyInspector(
          { action: 'regenerateResult', ok: true, mdPath: res.mdPath },
          message.context
        );
      } catch (err) {
        this.api.sendToPropertyInspector(
          { action: 'regenerateResult', ok: false, error: err.message },
          message.context
        );
      }
    }
  }

  stop() {
    for (const instance of this.instances.values()) {
      if (instance.feedbackTimer) clearTimeout(instance.feedbackTimer);
    }
    for (const conn of this.connections.values()) {
      conn.client.stop();
    }
    this.instances.clear();
    this.connections.clear();
    this.sessions.clear();
  }
}

const isMainEntry = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainEntry) {
  const app = new MarkerPluginApp();
  app.start();
}
