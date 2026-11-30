const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const EventEmitter = require('node:events');
const vm = require('node:vm');

async function loadModules() {
  const base = path.join(__dirname, '..', 'com.ulanzi.obsrecordingmarkers.ulanziPlugin', 'plugin');
  const i18n = await import('file://' + path.join(base, 'i18n.js').replace(/\\/g, '/'));
  const obs = await import('file://' + path.join(base, 'obs-client.js').replace(/\\/g, '/'));
  const sessions = await import('file://' + path.join(base, 'sessions.js').replace(/\\/g, '/'));
  const store = await import('file://' + path.join(base, 'marker-store.js').replace(/\\/g, '/'));
  const app = await import('file://' + path.join(base, 'app.js').replace(/\\/g, '/'));
  return { i18n, obs, sessions, store, app };
}

function createFakeWebSocketClass() {
  const instances = [];
  class FakeWebSocket extends EventEmitter {
    constructor(url) {
      super();
      this.url = url;
      this.readyState = 1;
      this.sent = [];
      instances.push(this);
    }
    send(data) {
      this.sent.push(JSON.parse(data));
    }
    close(code = 1000) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.emit('close', code);
    }
    receive(obj) {
      this.emit('message', JSON.stringify(obj));
    }
  }
  return { FakeWebSocket, instances };
}

function createFakeUlanziApi() {
  const emitter = new EventEmitter();
  const calls = {
    stateIcons: [],
    alerts: [],
    toInspector: [],
    connectedUuid: null
  };
  return {
    calls,
    connect(uuid) { calls.connectedUuid = uuid; },
    onAdd(fn) { emitter.on('add', fn); },
    onParamFromApp(fn) { emitter.on('paramfromapp', fn); },
    onParamFromPlugin(fn) { emitter.on('paramfromplugin', fn); },
    onSetActive(fn) { emitter.on('setactive', fn); },
    onClear(fn) { emitter.on('clear', fn); },
    onRun(fn) { emitter.on('run', fn); },
    onSendToPlugin(fn) { emitter.on('sendToPlugin', fn); },
    setStateIcon(context, state, text) {
      calls.stateIcons.push({ context, state, text });
    },
    showAlert(context) {
      calls.alerts.push(context);
    },
    sendToPropertyInspector(payload, context) {
      calls.toInspector.push({ payload, context });
    },
    emitHost(event, msg) {
      emitter.emit(event, msg);
    }
  };
}

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'ulanzi-obs-markers-'));
}

test('OBS timecode parsing and formatting preserve >2h, milliseconds, and >24h', async () => {
  const { obs } = await loadModules();

  const twoHours = obs.resolveRecordingTime({
    outputActive: true,
    outputDuration: 8225750,
    outputTimecode: '02:17:05.750'
  });
  assert.equal(twoHours.timeMs, 8225750);
  assert.equal(twoHours.timecode, '02:17:05.750');
  assert.equal(twoHours.shortTime, '02:17:05');

  const over24h = obs.resolveRecordingTime({
    outputActive: true,
    outputTimecode: '26:04:09.125'
  });
  assert.equal(over24h.timeMs, (((26 * 60 + 4) * 60 + 9) * 1000) + 125);
  assert.equal(over24h.timecode, '26:04:09.125');
  assert.equal(over24h.shortTime, '26:04:09');
  assert.equal(obs.formatMsToTimecode(over24h.timeMs), '26:04:09.125');
});

test('OBS WebSocket v5 auth, fresh GetRecordStatus on click, paused state, and clean .txt-only output', async () => {
  const { obs, app } = await loadModules();
  const { FakeWebSocket, instances } = createFakeWebSocketClass();
  const api = createFakeUlanziApi();
  const tmpDir = await makeTempDir();

  const plugin = new app.MarkerPluginApp({
    api,
    obsOptions: { WebSocketImpl: FakeWebSocket, requestTimeoutMs: 500, reconnectDelayMs: 5000 },
    debounceMs: 0,
    feedbackMs: 50
  });
  plugin.start();

  try {
    api.emitHost('add', {
      context: 'ctx-1',
      param: { host: '127.0.0.1', port: 4455, password: 'secret', label: 'Review', outputFolder: tmpDir, language: 'en' }
    });

    assert.equal(instances.length, 1);
    const ws = instances[0];

    ws.receive({ op: 0, d: { authentication: { salt: 'salt123', challenge: 'chal456' } } });
    assert.equal(ws.sent[0].d.authentication, obs.computeAuth('secret', 'salt123', 'chal456'));

    ws.receive({ op: 2, d: {} });
    ws.receive({
      op: 7,
      d: { requestId: ws.sent[1].d.requestId, requestStatus: { result: true }, responseData: { outputActive: true, outputPaused: false, outputDuration: 10000, outputTimecode: '00:00:10.000' } }
    });

    const runPromise = plugin.handleRun({ context: 'ctx-1' });
    await new Promise((r) => setTimeout(r, 10));
    const req = ws.sent[ws.sent.length - 1];
    assert.equal(req.op, 6);
    assert.equal(req.d.requestType, 'GetRecordStatus');

    ws.receive({
      op: 7,
      d: {
        requestId: req.d.requestId,
        requestStatus: { result: true },
        responseData: { outputActive: true, outputPaused: true, outputDuration: 2292500, outputTimecode: '00:38:12.500' }
      }
    });

    const result = await runPromise;
    assert.equal(result.ok, true);
    assert.equal(result.marker.timeMs, 2292500);
    assert.equal(result.marker.paused, true);
    assert.ok(result.txtPath.endsWith('.txt'));

    // Only a single .txt file should exist (no .jsonl, no .md)
    const files = await fs.readdir(tmpDir);
    assert.equal(files.length, 1);
    assert.ok(files[0].endsWith('.txt'));

    const txt = await fs.readFile(result.txtPath, 'utf8');
    assert.match(txt, /Recording markers/);
    assert.match(txt, /00:38:12 — Review \(Paused\)/);
    assert.doesNotMatch(txt, /\| --- \|/);
  } finally {
    plugin.stop();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Not recording, timeout, and auth error produce no fake markers', async () => {
  const { app } = await loadModules();
  const { FakeWebSocket, instances } = createFakeWebSocketClass();
  const api = createFakeUlanziApi();
  const tmpDir = await makeTempDir();

  const plugin = new app.MarkerPluginApp({
    api,
    obsOptions: { WebSocketImpl: FakeWebSocket, requestTimeoutMs: 60, reconnectDelayMs: 5000 },
    debounceMs: 0,
    feedbackMs: 50
  });
  plugin.start();

  try {
    api.emitHost('add', {
      context: 'ctx-err',
      param: { host: '127.0.0.1', port: 4455, password: 'bad', label: 'Mistake', outputFolder: tmpDir, language: 'en' }
    });
    const ws = instances[0];
    ws.receive({ op: 0, d: {} });
    ws.receive({ op: 2, d: {} });
    ws.receive({
      op: 7,
      d: { requestId: ws.sent[1].d.requestId, requestStatus: { result: true }, responseData: { outputActive: false } }
    });

    const p1 = plugin.handleRun({ context: 'ctx-err' });
    await new Promise((r) => setTimeout(r, 5));
    const req1 = ws.sent[ws.sent.length - 1];
    ws.receive({
      op: 7,
      d: { requestId: req1.d.requestId, requestStatus: { result: true }, responseData: { outputActive: false } }
    });
    const r1 = await p1;
    assert.equal(r1.ok, false);
    assert.equal(r1.reason, 'not_recording');

    const r2 = await plugin.handleRun({ context: 'ctx-err' });
    assert.equal(r2.ok, false);
    assert.equal(r2.reason, 'obs_error');

    ws.close(4009);
    const r3 = await plugin.handleRun({ context: 'ctx-err' });
    assert.equal(r3.ok, false);
    assert.equal(r3.reason, 'obs_error');

    const files = await fs.readdir(tmpDir);
    assert.equal(files.length, 0);
  } finally {
    plugin.stop();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Two buttons share one session with different labels under concurrent clicks', async () => {
  const { app } = await loadModules();
  const { FakeWebSocket, instances } = createFakeWebSocketClass();
  const api = createFakeUlanziApi();
  const tmpDir = await makeTempDir();

  const plugin = new app.MarkerPluginApp({
    api,
    obsOptions: { WebSocketImpl: FakeWebSocket, requestTimeoutMs: 500, reconnectDelayMs: 5000 },
    debounceMs: 0,
    feedbackMs: 50
  });
  plugin.start();

  try {
    api.emitHost('add', {
      context: 'btn-mistake',
      param: { host: '127.0.0.1', port: 4455, password: '', label: 'Mistake', outputFolder: tmpDir, language: 'en' }
    });
    api.emitHost('add', {
      context: 'btn-highlight',
      param: { host: '127.0.0.1', port: 4455, password: '', label: 'Highlight', outputFolder: tmpDir, language: 'en' }
    });

    assert.equal(instances.length, 1);
    const ws = instances[0];
    ws.receive({ op: 0, d: {} });
    ws.receive({ op: 2, d: {} });
    ws.receive({
      op: 7,
      d: { requestId: ws.sent[1].d.requestId, requestStatus: { result: true }, responseData: { outputActive: true, outputDuration: 1000, outputTimecode: '00:00:01.000' } }
    });

    const p1 = plugin.handleRun({ context: 'btn-mistake' });
    const p2 = plugin.handleRun({ context: 'btn-highlight' });

    await new Promise((r) => setTimeout(r, 10));
    const req1 = ws.sent[ws.sent.length - 1];
    ws.receive({
      op: 7,
      d: { requestId: req1.d.requestId, requestStatus: { result: true }, responseData: { outputActive: true, outputDuration: 60000, outputTimecode: '00:01:00.000' } }
    });
    const r1 = await p1;

    await new Promise((r) => setTimeout(r, 10));
    const req2 = ws.sent[ws.sent.length - 1];
    ws.receive({
      op: 7,
      d: { requestId: req2.d.requestId, requestStatus: { result: true }, responseData: { outputActive: true, outputDuration: 120000, outputTimecode: '00:02:00.000' } }
    });
    const r2 = await p2;

    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r1.txtPath, r2.txtPath);

    const txt = await fs.readFile(r1.txtPath, 'utf8');
    assert.match(txt, /00:01:00 — Mistake/);
    assert.match(txt, /00:02:00 — Highlight/);
  } finally {
    plugin.stop();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Consecutive recordings use separate sessions and ambiguous reconnect does not merge histories', async () => {
  const { sessions } = await loadModules();
  const mgr = new sessions.SessionManager('127.0.0.1:4455');

  const s1 = mgr.handleRecordStateChanged({ outputState: 'OBS_WEBSOCKET_OUTPUT_STARTED' }).session;
  const stop1 = mgr.handleRecordStateChanged({ outputState: 'OBS_WEBSOCKET_OUTPUT_STOPPED', outputPath: 'C:/Videos/rec1.mkv' });
  assert.equal(stop1.closedSession.sessionId, s1.sessionId);
  assert.equal(stop1.closedSession.videoPath, 'C:/Videos/rec1.mkv');

  const s2 = mgr.handleRecordStateChanged({ outputState: 'OBS_WEBSOCKET_OUTPUT_STARTED' }).session;
  assert.notEqual(s2.sessionId, s1.sessionId);

  const interrupted = mgr.handleDisconnected();
  assert.equal(interrupted.sessionId, s2.sessionId);
  assert.equal(interrupted.interrupted, true);
  assert.equal(mgr.getActiveSession(), null);

  const s3 = mgr.ensureActiveSession();
  assert.notEqual(s3.sessionId, s2.sessionId);
  assert.equal(s3.lateJoin, true);
  assert.equal(s3.uncertainAssociation, true);
});

test('Write failure reports error without false success', async () => {
  const { store, sessions } = await loadModules();
  const tmpDir = await makeTempDir();

  try {
    const failingStore = new store.MarkerStore({
      fsImpl: {
        mkdir: async () => {},
        open: async () => { throw new Error('EACCES: permission denied'); }
      }
    });
    const mgr = new sessions.SessionManager('127.0.0.1:4455');
    const s1 = mgr.startSession();
    await assert.rejects(
      () => failingStore.recordMarker({
        outputFolder: tmpDir,
        session: s1,
        label: 'Error test',
        timeMs: 5000,
        timecode: '00:00:05.000',
        paused: false
      }),
      /EACCES/
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Settings preserve custom labels across language changes and i18n dictionaries are complete', async () => {
  const { i18n, app } = await loadModules();

  const enKeys = Object.keys(i18n.messages.en).sort();
  const ptKeys = Object.keys(i18n.messages['pt-BR']).sort();
  assert.deepEqual(enKeys, ptKeys);

  const piI18nPath = path.join(__dirname, '..', 'com.ulanzi.obsrecordingmarkers.ulanziPlugin', 'property-inspector', 'i18n.js');
  const piCode = await fs.readFile(piI18nPath, 'utf8');
  const sandbox = { globalThis: {} };
  vm.runInNewContext(piCode, sandbox);
  const piEn = Object.keys(sandbox.globalThis.MarkerI18n.messages.en).sort();
  const piPt = Object.keys(sandbox.globalThis.MarkerI18n.messages['pt-BR']).sort();
  assert.deepEqual(piEn, piPt);
  for (const key of piEn) {
    assert.equal(sandbox.globalThis.MarkerI18n.messages.en[key], i18n.messages.en[key]);
    assert.equal(sandbox.globalThis.MarkerI18n.messages['pt-BR'][key], i18n.messages['pt-BR'][key]);
  }

  const cfgEn = app.normalizeSettings({ language: 'en', label: 'Refazer intro' });
  const cfgPt = app.normalizeSettings({ ...cfgEn, language: 'pt-BR' });
  assert.equal(cfgPt.label, 'Refazer intro');
  assert.equal(cfgPt.language, 'pt-BR');
});
