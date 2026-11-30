// Silence SDK debug logging so OBS passwords never appear in logs.
if (typeof Utils !== 'undefined') {
  Utils.log = () => {};
}

const form = document.getElementById('settings');
const languageInput = document.getElementById('language');
const labelInput = document.getElementById('label');
const outputFolderInput = document.getElementById('outputFolder');
const chooseFolderBtn = document.getElementById('chooseFolder');
const openFolderBtn = document.getElementById('openFolder');
const effectiveFolderValue = document.getElementById('effectiveFolderValue');
const noticeEl = document.getElementById('notice');
const obsStatusEl = document.getElementById('obsStatus');

let savedSettings = {
  language: 'en',
  host: '127.0.0.1',
  port: 4455,
  password: '',
  label: '',
  outputFolder: ''
};
let lastNoticeKey = '';
let lastNoticeIsError = false;
let lastPhase = '';

function currentLanguage() {
  return MarkerI18n.normalizeLanguage(languageInput.value);
}

function setNotice(key, isError = false) {
  lastNoticeKey = key;
  lastNoticeIsError = isError;
  noticeEl.className = isError ? 'error' : '';
  noticeEl.textContent = key ? MarkerI18n.translate(currentLanguage(), key) : '';
}

function renderStatus() {
  if (!lastPhase) {
    obsStatusEl.textContent = '';
    return;
  }
  const lang = currentLanguage();
  const key = lastPhase === 'ready'
    ? 'statusConnected'
    : (lastPhase === 'auth' ? 'statusAuthError' : (lastPhase === 'error' ? 'statusError' : 'statusOffline'));
  obsStatusEl.textContent = MarkerI18n.translate(lang, key);
}

function translateForm() {
  const lang = currentLanguage();
  document.documentElement.lang = lang;
  document.title = MarkerI18n.translate(lang, 'title');
  for (const el of document.querySelectorAll('[data-i18n]')) {
    el.textContent = MarkerI18n.translate(lang, el.dataset.i18n);
  }
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) {
    el.placeholder = MarkerI18n.translate(lang, el.dataset.i18nPlaceholder);
  }
  if (lastNoticeKey) {
    noticeEl.textContent = MarkerI18n.translate(lang, lastNoticeKey);
  }
  renderStatus();
}

function normalizeFormValues(raw) {
  return {
    language: MarkerI18n.normalizeLanguage(raw.language),
    host: String(raw.host || '127.0.0.1').trim() || '127.0.0.1',
    port: Number(raw.port) || 4455,
    password: String(raw.password ?? ''),
    label: typeof raw.label === 'string' ? raw.label.trim() : '',
    outputFolder: typeof raw.outputFolder === 'string' ? raw.outputFolder.trim() : ''
  };
}

function load(message) {
  savedSettings = normalizeFormValues({ ...savedSettings, ...(message?.param || {}) });
  for (const input of form.elements) {
    if (input.name && savedSettings[input.name] !== undefined) {
      input.value = savedSettings[input.name];
    }
  }
  translateForm();
  $UD.sendToPlugin({ action: 'getStatus', settings: savedSettings });
}

for (const btn of document.querySelectorAll('.preset-btn')) {
  btn.addEventListener('click', () => {
    labelInput.value = MarkerI18n.translate(currentLanguage(), btn.dataset.preset);
  });
}

chooseFolderBtn.addEventListener('click', () => {
  if (typeof $UD.selectFolderDialog === 'function') {
    $UD.selectFolderDialog();
  }
});

openFolderBtn.addEventListener('click', () => {
  $UD.sendToPlugin({
    action: 'openOutputFolder',
    outputFolder: outputFolderInput.value.trim(),
    settings: savedSettings
  });
});

languageInput.addEventListener('change', translateForm);

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  savedSettings = normalizeFormValues(Object.fromEntries(new FormData(form)));
  $UD.sendParamFromPlugin(savedSettings);
  translateForm();
  setNotice('savedNotice', false);
  $UD.sendToPlugin({ action: 'getStatus', settings: savedSettings });
});

$UD.onAdd(load);
$UD.onParamFromApp(load);

if (typeof $UD.onSelectdialog === 'function') {
  $UD.onSelectdialog((message) => {
    const selected = message?.path || message?.param?.path || message?.folder || '';
    if (typeof selected === 'string' && selected.trim()) {
      outputFolderInput.value = selected.trim();
      effectiveFolderValue.textContent = selected.trim();
    }
  });
}

if (typeof $UD.onSendToPropertyInspector === 'function') {
  $UD.onSendToPropertyInspector((message) => {
    const payload = message?.payload || message?.param || {};
    if (payload.action === 'status') {
      if (payload.effectiveFolder) {
        effectiveFolderValue.textContent = payload.effectiveFolder;
      }
      if (payload.phase) {
        lastPhase = payload.phase;
        renderStatus();
      }
    } else if (payload.action === 'openFolderResult') {
      if (payload.effectiveFolder) {
        effectiveFolderValue.textContent = payload.effectiveFolder;
      }
      setNotice(payload.ok ? 'folderOpened' : 'folderOpenError', !payload.ok);
    }
  });
}

translateForm();
$UD.connect('com.ulanzi.ulanzistudio.obsrecordingmarkers.mark');
