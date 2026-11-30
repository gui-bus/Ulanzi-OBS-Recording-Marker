import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { translate } from './i18n.js';
import { formatMsToShortTime } from './obs-client.js';
import { SCHEMA_VERSION } from './sessions.js';

export function getDefaultOutputFolder() {
  return path.join(os.homedir(), 'Documents', 'OBS Recording Markers');
}

/**
 * Validates and resolves the configured output folder.
 */
export function resolveOutputFolder(configuredPath) {
  const raw = typeof configuredPath === 'string' ? configuredPath.trim() : '';
  if (!raw) return getDefaultOutputFolder();
  if (raw.includes('\0')) {
    throw new Error('Output folder path contains invalid null character');
  }
  return path.resolve(raw);
}

/**
 * Sanitizes a marker label for storage and display (never used as a filename).
 */
export function sanitizeLabel(label, fallback = 'Mark') {
  const cleaned = String(label ?? '')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

/**
 * Formats a safe filename stem: YYYY-MM-DD_HH-MM-SS_<sessionId>
 */
export function formatSessionFilenameBase(startedAtIso, sessionId) {
  const date = new Date(startedAtIso || Date.now());
  const valid = !Number.isNaN(date.getTime());
  const d = valid ? date : new Date();
  const yyyy = String(d.getFullYear()).padStart(4, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const safeId = String(sessionId || crypto.randomUUID()).replace(/[^a-zA-Z0-9_-]/g, '');
  return `${yyyy}-${mm}-${dd}_${hh}-${mi}-${ss}_${safeId}`;
}

/**
 * Renders a clean, Notepad-friendly plain text document from session metadata and markers.
 */
export function renderTextReport(sessionData, markers, language = 'en') {
  const t = (key) => translate(language, key);
  const lines = [];
  lines.push(t('mdTitle'));
  lines.push('========================================');
  lines.push(`${t('mdVideo')}: ${sessionData.videoPath || t('mdVideoUnknown')}`);
  lines.push(`${t('mdSession')}: ${sessionData.sessionId}`);

  if (sessionData.lateJoin) {
    lines.push('');
    lines.push(t('mdLateJoin'));
  }
  if (sessionData.uncertainAssociation) {
    lines.push('');
    lines.push(t('mdUncertain'));
  }
  if (Array.isArray(sessionData.fileSplits) && sessionData.fileSplits.length > 0) {
    lines.push('');
    lines.push(t('mdFileSplits'));
    for (const split of sessionData.fileSplits) {
      lines.push(`  - ${split.newOutputPath} (${split.observedAt})`);
    }
  }

  lines.push('');
  for (const m of markers) {
    const shortTime = typeof m.timeMs === 'number'
      ? formatMsToShortTime(m.timeMs)
      : String(m.timecode || '').replace(/\.\d+$/, '');
    const suffix = m.paused ? ` (${t('mdStatePaused')})` : '';
    lines.push(`${shortTime} — ${m.label}${suffix}`);
  }
  lines.push('');
  return lines.join('\r\n');
}

/**
 * Reliable per-session serialized atomic .txt store.
 */
export class MarkerStore {
  constructor(options = {}) {
    this.fsImpl = options.fsImpl || fs;
    this.queues = new Map();
  }

  enqueue(sessionId, task) {
    const prev = this.queues.get(sessionId) || Promise.resolve();
    const next = prev.then(task, task);
    const cleanup = next.then(() => {}, () => {}).finally(() => {
      if (this.queues.get(sessionId) === cleanup) {
        this.queues.delete(sessionId);
      }
    });
    this.queues.set(sessionId, cleanup);
    return next;
  }

  async writeTextAtomic(txtPath, content) {
    const tmpPath = `${txtPath}.tmp.${crypto.randomUUID()}`;
    const handle = await this.fsImpl.open(tmpPath, 'w');
    try {
      await handle.writeFile(content, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await this.fsImpl.rename(tmpPath, txtPath);
  }

  async ensureSessionFile(outputFolder, session) {
    if (session.fileInitialized && session.txtPath) {
      return;
    }
    const dir = resolveOutputFolder(outputFolder);
    await this.fsImpl.mkdir(dir, { recursive: true });
    const base = formatSessionFilenameBase(session.startedAt, session.sessionId);
    session.txtPath = path.join(dir, `${base}.txt`);
    if (!Array.isArray(session.markers)) {
      session.markers = [];
    }
    session.fileInitialized = true;
  }

  /**
   * Persists a marker atomically to the session's .txt file.
   * Deduplicates by markerId.
   */
  recordMarker({ outputFolder, session, markerId, label, timeMs, timecode, paused, clickedAt, language = 'en' }) {
    return this.enqueue(session.sessionId, async () => {
      const id = markerId || crypto.randomUUID();
      if (session.markerIds.has(id)) {
        return {
          duplicate: true,
          saved: true,
          txtPath: session.txtPath
        };
      }

      await this.ensureSessionFile(outputFolder, session);

      const sequence = session.markerCount + 1;
      const event = {
        type: 'marker',
        schemaVersion: session.schemaVersion ?? SCHEMA_VERSION,
        sessionId: session.sessionId,
        markerId: id,
        sequence,
        label: sanitizeLabel(label, translate(language, 'defaultLabel')),
        timeMs,
        timecode,
        paused: Boolean(paused),
        clickedAt: clickedAt || new Date().toISOString()
      };

      const nextMarkers = [...session.markers, event];
      const content = renderTextReport(session, nextMarkers, language);
      await this.writeTextAtomic(session.txtPath, content);

      session.markers = nextMarkers;
      session.markerCount = sequence;
      session.markerIds.add(id);

      return {
        duplicate: false,
        saved: true,
        txtPath: session.txtPath,
        marker: event
      };
    });
  }

  recordFileSplit({ session, language = 'en' }) {
    if (!session || !session.fileInitialized || !session.txtPath) {
      return Promise.resolve({ skipped: true });
    }
    return this.enqueue(session.sessionId, async () => {
      const content = renderTextReport(session, session.markers || [], language);
      await this.writeTextAtomic(session.txtPath, content);
      return { ok: true, txtPath: session.txtPath };
    });
  }

  finalizeSession({ session, language = 'en' }) {
    if (!session || !session.fileInitialized || !session.txtPath) {
      return Promise.resolve({ skipped: true });
    }
    return this.enqueue(session.sessionId, async () => {
      const content = renderTextReport(session, session.markers || [], language);
      await this.writeTextAtomic(session.txtPath, content);
      return { ok: true, txtPath: session.txtPath };
    });
  }
}
