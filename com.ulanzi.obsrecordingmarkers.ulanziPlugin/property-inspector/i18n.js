/* Browser-side translations for the Property Inspector (kept in sync with plugin/i18n.js). */
(function (root) {
  const messages = {
    en: {
      title: 'OBS recording markers',
      instructions: 'In OBS: Tools → WebSocket Server Settings. Enable the server and enter the connection details below.',
      language: 'Language',
      host: 'OBS address',
      port: 'Port',
      password: 'WebSocket password',
      label: 'Marker label',
      labelPlaceholder: 'e.g. Review, Mistake, Highlight',
      presets: 'Quick presets',
      presetReview: 'Review',
      presetMistake: 'Mistake',
      presetHighlight: 'Highlight',
      outputFolder: 'Output folder',
      outputFolderPlaceholder: 'Default: Documents/OBS Recording Markers',
      chooseFolder: 'Choose folder',
      effectiveFolder: 'Effective output folder',
      openFolder: 'Open output folder',
      save: 'Save and connect',
      savedNotice: 'Settings sent. Press the key during a recording to mark a moment.',
      folderOpened: 'Output folder opened.',
      folderOpenError: 'Could not open output folder.',
      privacy: 'The password is stored in Ulanzi Studio’s local settings and is never written to marker files or logs. Pressing this key only records timestamps and never controls OBS.',
      defaultLabel: 'Mark',
      statusConnected: 'Connected to OBS',
      statusOffline: 'Disconnected from OBS',
      statusAuthError: 'OBS authentication failed',
      statusError: 'OBS connection error'
    },
    'pt-BR': {
      title: 'Marcadores de gravação do OBS',
      instructions: 'No OBS: Ferramentas → Configurações do servidor WebSocket. Ative o servidor e informe os dados abaixo.',
      language: 'Idioma',
      host: 'Endereço do OBS',
      port: 'Porta',
      password: 'Senha do WebSocket',
      label: 'Rótulo da marcação',
      labelPlaceholder: 'ex.: Revisar, Erro, Destaque',
      presets: 'Atalhos rápidos',
      presetReview: 'Revisar',
      presetMistake: 'Erro',
      presetHighlight: 'Destaque',
      outputFolder: 'Pasta de saída',
      outputFolderPlaceholder: 'Padrão: Documents/OBS Recording Markers',
      chooseFolder: 'Escolher pasta',
      effectiveFolder: 'Pasta de saída efetiva',
      openFolder: 'Abrir pasta de saída',
      save: 'Salvar e conectar',
      savedNotice: 'Configurações enviadas. Pressione o botão durante uma gravação para marcar um momento.',
      folderOpened: 'Pasta de saída aberta.',
      folderOpenError: 'Não foi possível abrir a pasta de saída.',
      privacy: 'A senha é armazenada nas configurações locais do Ulanzi Studio e nunca é gravada nos arquivos de marcação ou logs. Este botão apenas registra tempos e nunca controla o OBS.',
      defaultLabel: 'Marcar',
      statusConnected: 'Conectado ao OBS',
      statusOffline: 'Desconectado do OBS',
      statusAuthError: 'Falha de autenticação no OBS',
      statusError: 'Erro de conexão com o OBS'
    }
  };

  function normalizeLanguage(language) {
    return Object.prototype.hasOwnProperty.call(messages, language) ? language : 'en';
  }

  function translate(language, key) {
    const lang = normalizeLanguage(language);
    return messages[lang][key] ?? messages.en[key] ?? key;
  }

  root.MarkerI18n = { messages, normalizeLanguage, translate };
})(globalThis);
