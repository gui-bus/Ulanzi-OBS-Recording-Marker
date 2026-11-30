import crypto from 'node:crypto';
import EventEmitter from 'node:events';
import WebSocket from 'ws';

export const OBS_DEFAULT_HOST = '127.0.0.1';
export const OBS_DEFAULT_PORT = 4455;
export const OBS_EVENT_SUBSCRIPTION_OUTPUTS = 64;

/**
 * Computes OBS WebSocket v5 challenge-response authentication string.
 */
export function computeAuth(password, salt, challenge) {
  const secret = crypto
    .createHash('sha256')
    .update(String(password ?? '') + String(salt ?? ''))
    .digest('base64');
  return crypto
    .createHash('sha256')
    .update(secret + String(challenge ?? ''))
    .digest('base64');
}

/**
 * Parses an OBS timecode (HH:MM:SS or HH:MM:SS.mmm, supporting hours > 24) to milliseconds.
 * Returns null if invalid.
 */
export function parseTimecodeToMs(timecode) {
  if (typeof timecode !== 'string') return null;
  const match = /^(\d+):([0-5]\d):([0-5]\d)(?:\.(\d{1,3}))?$/.exec(timecode.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const msPart = match[4] ? Number(match[4].padEnd(3, '0')) : 0;
  if (!Number.isSafeInteger(hours)) return null;
  return (((hours * 60 + minutes) * 60 + seconds) * 1000) + msPart;
}

/**
 * Formats milliseconds into HH:MM:SS.mmm (supports hours > 24).
 */
export function formatMsToTimecode(ms) {
  const safeMs = Math.max(0, Math.floor(Number(ms) || 0));
  const totalSeconds = Math.floor(safeMs / 1000);
  const milliseconds = safeMs % 1000;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`;
}

/**
 * Formats milliseconds into HH:MM:SS for compact key display.
 */
export function formatMsToShortTime(ms) {
  return formatMsToTimecode(ms).slice(0, -4);
}

/**
 * Resolves { timeMs, timecode, shortTime } from an OBS GetRecordStatus response.
 * Prefers valid numeric outputDuration; falls back to parsing outputTimecode.
 * Never fabricates time using wall-clock Date.now().
 */
export function resolveRecordingTime(status) {
  if (!status || typeof status !== 'object') return null;
  const hasValidDuration = typeof status.outputDuration === 'number' && Number.isFinite(status.outputDuration) && status.outputDuration >= 0;
  const parsedFromTimecode = parseTimecodeToMs(status.outputTimecode);

  let timeMs = null;
  if (hasValidDuration) {
    timeMs = Math.floor(status.outputDuration);
  } else if (parsedFromTimecode !== null) {
    timeMs = parsedFromTimecode;
  }

  if (timeMs === null) return null;

  const rawTimecode = typeof status.outputTimecode === 'string' && parseTimecodeToMs(status.outputTimecode) !== null
    ? status.outputTimecode.trim()
    : formatMsToTimecode(timeMs);

  return {
    timeMs,
    timecode: rawTimecode,
    shortTime: formatMsToShortTime(timeMs)
  };
}

/**
 * OBS WebSocket v5 client for Node.js.
 * Emits:
 *  - 'phase' (phase: 'offline' | 'connecting' | 'ready' | 'auth' | 'error')
 *  - 'recordStateChanged' (eventData)
 *  - 'recordFileChanged' (eventData)
 */
export class ObsClient extends EventEmitter {
  constructor(config = {}, options = {}) {
    super();
    this.host = String(config.host || OBS_DEFAULT_HOST).trim() || OBS_DEFAULT_HOST;
    this.port = Number(config.port) || OBS_DEFAULT_PORT;
    this.password = String(config.password ?? '');

    this.WebSocketImpl = options.WebSocketImpl || WebSocket;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 5000;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 8000;
    this.reconnectDelayMs = options.reconnectDelayMs ?? 3000;

    this.socket = null;
    this.phase = 'offline';
    this.stopped = false;
    this.sequence = 0;
    this.pending = new Map();
    this.reconnectTimer = null;
    this.handshakeTimer = null;

    if (options.autoConnect !== false) {
      this.connect();
    }
  }

  get targetId() {
    const formattedHost = this.host.includes(':') && !this.host.startsWith('[')
      ? `[${this.host}]`
      : this.host;
    return `${formattedHost}:${this.port}`;
  }

  setPhase(phase) {
    if (this.stopped) return;
    const changed = this.phase !== phase;
    this.phase = phase;
    if (changed) {
      this.emit('phase', phase);
    }
  }

  connect() {
    if (this.stopped) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.setPhase('connecting');

    let ws;
    try {
      ws = new this.WebSocketImpl(`ws://${this.targetId}`);
    } catch {
      this.setPhase('offline');
      this.scheduleReconnect();
      return;
    }

    this.socket = ws;
    clearTimeout(this.handshakeTimer);
    this.handshakeTimer = setTimeout(() => {
      if (this.socket === ws) {
        try { ws.close(); } catch { /* ignore */ }
      }
    }, this.handshakeTimeoutMs);

    const onMessage = (rawData) => {
      if (this.socket !== ws || this.stopped) return;
      try {
        const text = typeof rawData === 'string'
          ? rawData
          : (rawData && typeof rawData.data === 'string' ? rawData.data : String(rawData));
        const message = JSON.parse(text);
        this.handleMessage(ws, message);
      } catch {
        this.setPhase('error');
        try { ws.close(); } catch { /* ignore */ }
      }
    };

    const onError = () => {
      if (this.socket !== ws) return;
      try { ws.close(); } catch { /* ignore */ }
    };

    const onClose = (codeOrEvent) => {
      if (this.socket !== ws) return;
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
      this.socket = null;
      const code = typeof codeOrEvent === 'number' ? codeOrEvent : codeOrEvent?.code;
      const reasonPhase = code === 4009 ? 'auth' : 'offline';
      this.rejectPending(new Error(code === 4009 ? 'OBS authentication failed' : 'OBS disconnected'));
      if (!this.stopped) {
        this.setPhase(reasonPhase);
        this.scheduleReconnect();
      }
    };

    if (typeof ws.on === 'function') {
      ws.on('message', onMessage);
      ws.on('error', onError);
      ws.on('close', onClose);
    } else {
      ws.onmessage = onMessage;
      ws.onerror = onError;
      ws.onclose = onClose;
    }
  }

  handleMessage(ws, message) {
    const { op, d } = message || {};
    if (op === 0) {
      // Hello
      const identify = {
        rpcVersion: 1,
        eventSubscriptions: OBS_EVENT_SUBSCRIPTION_OUTPUTS
      };
      if (d?.authentication) {
        identify.authentication = computeAuth(
          this.password,
          d.authentication.salt,
          d.authentication.challenge
        );
      }
      if (ws.readyState === 1) {
        ws.send(JSON.stringify({ op: 1, d: identify }));
      }
      return;
    }

    if (op === 2) {
      // Identified
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
      this.setPhase('ready');
      return;
    }

    if (op === 5 && d) {
      // Event
      if (d.eventType === 'RecordStateChanged') {
        this.emit('recordStateChanged', d.eventData || {});
      } else if (d.eventType === 'RecordFileChanged') {
        this.emit('recordFileChanged', d.eventData || {});
      }
      return;
    }

    if (op === 7 && d) {
      // RequestResponse
      const pending = this.pending.get(d.requestId);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(d.requestId);
      if (d.requestStatus?.result) {
        pending.resolve(d.responseData || {});
      } else {
        const err = new Error(d.requestStatus?.comment || 'OBS rejected the request');
        err.code = d.requestStatus?.code;
        pending.reject(err);
      }
    }
  }

  scheduleReconnect() {
    if (this.stopped) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), this.reconnectDelayMs);
  }

  request(requestType, requestData) {
    if (this.phase !== 'ready' || !this.socket || this.socket.readyState !== 1) {
      const err = new Error(this.phase === 'auth' ? 'OBS authentication failed' : 'OBS disconnected');
      err.phase = this.phase;
      return Promise.reject(err);
    }

    const requestId = String(++this.sequence);
    const payload = { op: 6, d: { requestType, requestId } };
    if (requestData !== undefined) {
      payload.d.requestData = requestData;
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        const err = new Error('OBS request timed out');
        err.code = 'TIMEOUT';
        reject(err);
        try { this.socket?.close(); } catch { /* ignore */ }
      }, this.requestTimeoutMs);

      this.pending.set(requestId, { resolve, reject, timer });
      try {
        this.socket.send(JSON.stringify(payload));
      } catch (sendErr) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(sendErr);
      }
    });
  }

  /**
   * Always performs a fresh GetRecordStatus request to OBS.
   */
  getRecordStatus() {
    return this.request('GetRecordStatus');
  }

  rejectPending(error) {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.handshakeTimer);
    this.reconnectTimer = null;
    this.handshakeTimer = null;
    this.rejectPending(new Error('OBS client stopped'));
    if (this.socket) {
      try { this.socket.close(); } catch { /* ignore */ }
      this.socket = null;
    }
    this.phase = 'offline';
  }
}
