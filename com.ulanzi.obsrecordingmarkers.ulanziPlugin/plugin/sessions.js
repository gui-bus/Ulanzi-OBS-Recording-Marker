import crypto from 'node:crypto';

export const SCHEMA_VERSION = 1;

/**
 * Tracks OBS recording sessions for a single OBS target (host:port).
 * Shared across all marker buttons connected to the same OBS instance.
 */
export class SessionManager {
  constructor(targetId) {
    this.targetId = String(targetId || '127.0.0.1:4455');
    this.activeSession = null;
    this.generation = 0;
    this.wasRecordingBeforeDisconnect = false;
  }

  getGeneration() {
    return this.generation;
  }

  getActiveSession() {
    return this.activeSession;
  }

  startSession({ lateJoin = false, uncertainAssociation = false, outputPath = null, observedAt = new Date().toISOString() } = {}) {
    this.generation += 1;
    const session = {
      schemaVersion: SCHEMA_VERSION,
      sessionId: crypto.randomUUID(),
      generation: this.generation,
      obsTarget: this.targetId,
      startedAt: observedAt,
      endedAt: null,
      lateJoin: Boolean(lateJoin),
      uncertainAssociation: Boolean(uncertainAssociation),
      interrupted: false,
      videoPath: outputPath || null,
      fileSplits: [],
      markerCount: 0,
      markerIds: new Set(),
      jsonlPath: null,
      mdPath: null,
      fileInitialized: false
    };
    this.activeSession = session;
    this.wasRecordingBeforeDisconnect = false;
    return session;
  }

  /**
   * Ensures an active session exists when OBS reports outputActive === true.
   * Used when connecting mid-recording or after an ambiguous reconnect.
   */
  ensureActiveSession(observedAt = new Date().toISOString()) {
    if (this.activeSession) return this.activeSession;
    return this.startSession({
      lateJoin: true,
      uncertainAssociation: this.wasRecordingBeforeDisconnect,
      observedAt
    });
  }

  /**
   * Handles OBS RecordStateChanged events.
   * Returns { event: 'started' | 'stopped' | 'noop', session, closedSession }
   */
  handleRecordStateChanged(eventData = {}, observedAt = new Date().toISOString()) {
    const state = eventData.outputState || '';
    const isStarted = state === 'OBS_WEBSOCKET_OUTPUT_STARTED' || (state === '' && eventData.outputActive === true);
    const isStopped = state === 'OBS_WEBSOCKET_OUTPUT_STOPPED' || (state === '' && eventData.outputActive === false);

    if (isStarted) {
      let closedSession = null;
      if (this.activeSession) {
        closedSession = this.closeActiveSession({ observedAt, interrupted: true });
      }
      const session = this.startSession({
        lateJoin: false,
        uncertainAssociation: false,
        outputPath: eventData.outputPath || null,
        observedAt
      });
      return { event: 'started', session, closedSession };
    }

    if (isStopped) {
      if (!this.activeSession) {
        this.wasRecordingBeforeDisconnect = false;
        this.generation += 1;
        return { event: 'noop', session: null, closedSession: null };
      }
      const closedSession = this.closeActiveSession({
        outputPath: eventData.outputPath || null,
        observedAt,
        interrupted: false
      });
      return { event: 'stopped', session: null, closedSession };
    }

    return { event: 'noop', session: this.activeSession, closedSession: null };
  }

  /**
   * Handles OBS RecordFileChanged events (file splitting during recording).
   */
  handleRecordFileChanged(eventData = {}, observedAt = new Date().toISOString()) {
    if (!this.activeSession || !eventData?.newOutputPath) return null;
    const split = {
      newOutputPath: String(eventData.newOutputPath),
      observedAt
    };
    this.activeSession.fileSplits.push(split);
    if (!this.activeSession.videoPath) {
      this.activeSession.videoPath = split.newOutputPath;
    }
    return { session: this.activeSession, split };
  }

  /**
   * Handles OBS WebSocket disconnection.
   * Preserves any active session as interrupted and marks next active recording as uncertain.
   */
  handleDisconnected(observedAt = new Date().toISOString()) {
    if (!this.activeSession) return null;
    const closedSession = this.closeActiveSession({ observedAt, interrupted: true });
    this.wasRecordingBeforeDisconnect = true;
    return closedSession;
  }

  closeActiveSession({ outputPath = null, observedAt = new Date().toISOString(), interrupted = false } = {}) {
    if (!this.activeSession) return null;
    const closed = this.activeSession;
    closed.endedAt = observedAt;
    closed.interrupted = Boolean(interrupted);
    if (outputPath) {
      closed.videoPath = String(outputPath);
    }
    this.activeSession = null;
    this.generation += 1;
    return closed;
  }
}
