# OBS Recording Markers para Ulanzi

![Capa do projeto OBS Recording Markers para Ulanzi](docs/images/obs-recording-markers-cover.jpg)

[English](README.md) | [Português](README.pt-BR.md)

Marque momentos importantes durante suas gravações do OBS com apenas um toque no Ulanzi D200X. Encontre erros, destaques e pontos de revisão rapidamente na edição de vídeos longos, sem digitar e sem sair da tela.

O botão apenas registra os tempos da gravação. Seus botões atuais de gravar e pausar continuam controlando o OBS.

## Baixar e instalar

Você precisa do **Ulanzi Studio 3.0.11 ou superior** e do **OBS com o servidor WebSocket v5 habilitado**.

1. Baixe o arquivo `OBS-Recording-Markers-1.0.0.zip` e extraia o conteúdo.
2. Feche completamente o Ulanzi Studio, inclusive pelo ícone perto do relógio do Windows.
3. Pressione **Win + R**, cole o caminho abaixo e pressione **Enter**:

   ```text
   %APPDATA%\Ulanzi\UlanziDeck\Plugins
   ```

4. Copie a pasta extraída **`com.ulanzi.obsrecordingmarkers.ulanziPlugin`** para dentro dessa pasta `Plugins`.
5. Abra o Ulanzi Studio. Procure **OBS Recording Markers** na lista de ações e arraste **Mark moment** para um ou mais botões vazios.
6. Siga a configuração do OBS abaixo para conectar o plugin.

A pasta instalada deve conter o arquivo `manifest.json` diretamente dentro dela:

```text
Plugins/
└── com.ulanzi.obsrecordingmarkers.ulanziPlugin/
    ├── manifest.json
    ├── package.json
    ├── plugin/
    ├── property-inspector/
    ├── resources/
    ├── libs/
    ├── plugin-common-node/
    ├── node_modules/
    └── SDK-LICENSE.txt
```

A instalação é feita por cópia da pasta; esse ZIP não é um pacote de importação do Marketplace. Todas as dependências Node.js já vêm empacotadas — não é necessário rodar `npm install` nem instalar Node.js separadamente.

### Instalar pelo PowerShell

Se preferir, coloque o `install-markers.ps1` na mesma pasta do ZIP. Feche o Ulanzi Studio, abra o PowerShell nessa pasta e execute:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-markers.ps1
```

O script extrai e copia o plugin automaticamente. Ao atualizar uma instalação existente, também cria um backup com data e hora. Abra novamente o Ulanzi Studio depois da instalação.

## Conectar ao OBS

O plugin suporta inglês e português do Brasil. Novos botões começam em inglês.

1. No OBS, abra **Ferramentas → Configurações do servidor WebSocket**.
2. Habilite o servidor WebSocket. Confira a **porta** e a **senha** nas informações de conexão.
3. Selecione o botão **Mark moment** no Ulanzi Studio. Em **Language**, escolha **Português (Brasil)** e preencha:

   | Campo | Valor |
   | --- | --- |
   | **Endereço do OBS** | `127.0.0.1` se o OBS estiver no mesmo computador |
   | **Porta** | A porta do servidor WebSocket, normalmente `4455` |
   | **Senha do WebSocket** | A senha do servidor WebSocket do OBS |
   | **Rótulo da marcação** | Texto salvo ao pressionar este botão (ex.: `Revisar`, `Erro`, `Destaque`) |
   | **Pasta de saída** | Pasta onde os arquivos `.txt` serão salvos (padrão: `Documents\OBS Recording Markers`) |

4. Clique em **Salvar e conectar**.
5. Inicie uma gravação pelo OBS ou pelos seus controles atuais. Pressione o botão de marcação sempre que quiser anotar um trecho.

Informe apenas o nome ou IP do computador no endereço, sem `ws://` e sem a porta. Você pode adicionar vários botões **Mark moment** com rótulos diferentes (como **Erro** e **Destaque**); todos os botões conectados ao mesmo OBS gravam no mesmo arquivo da sessão atual.

## Formato do arquivo gerado

Cada gravação gera um único arquivo `.txt` limpo, pronto para abrir no Bloco de Notas ou em qualquer editor de texto:

```text
Marcações da gravação
========================================
Vídeo: E:/Playlog/2026-11-30 15-32-15.mkv
Sessão: c488ed21-ce20-4db5-9b13-7b11e5d14ee5

00:12:43 — Revisar
00:38:12 — Erro
01:17:05 — Destaque
```

- Os arquivos usam o padrão `YYYY-MM-DD_HH-MM-SS_<sessionId>.txt` para evitar conflitos de nome.
- Cada clique grava de forma atômica e sincroniza em disco antes de exibir **Salvo** no botão.
- Ao encerrar a gravação, o OBS informa o caminho final do vídeo e o plugin atualiza a linha `Vídeo:` automaticamente.
- Clique em **Abrir pasta de saída** nas configurações do botão para abrir a pasta diretamente.

## Estados do botão

| Estado | Exibição | Ícone |
| --- | --- | --- |
| Pronto | Seu rótulo (e contador da sessão) | Marcador azul |
| Salvo | `Salvo` · `00:38:12` | Check verde |
| Sem gravação | `Sem gravação` | X vermelho |
| Desconectado | `Sem conexão` | X vermelho |
| Senha incorreta | `Senha inválida` | X vermelho |
| Erro de escrita | `Erro ao salvar` | X vermelho |

A tabela acima mostra os textos em português. As mensagens do botão acompanham o idioma escolhido em cada tecla.

Pressionar o botão faz uma consulta nova de `GetRecordStatus` no OBS e nunca inicia, para ou altera a gravação. Se a gravação estiver pausada, o tempo congelado fornecido pelo OBS é salvo com a indicação `(Pausado)`.

## Idioma e rótulos

Selecione **English** ou **Português (Brasil)** no campo de idioma das configurações do botão. A interface muda imediatamente. Clique em **Salvar e conectar** para salvar a escolha.

- Rótulos personalizados que você digitar são preservados e nunca são traduzidos automaticamente ao trocar o idioma.
- Os botões de atalho rápido (**Revisar**, **Erro**, **Destaque**) preenchem o campo de rótulo no idioma selecionado.

## Solução de problemas

| Problema | Solução |
| --- | --- |
| O plugin não aparece na lista | Feche totalmente e reabra o Ulanzi Studio. Confira se `manifest.json` está diretamente dentro da pasta instalada e se a versão do Studio é 3.0.11 ou superior. |
| A pasta `Plugins` não existe | Instale e abra o Ulanzi Studio primeiro, depois confira o caminho novamente. |
| **Sem conexão** | Confira se o OBS está aberto, se o servidor WebSocket está habilitado e se endereço e porta correspondem às configurações do OBS. |
| **Senha inválida** | Copie novamente a senha do WebSocket no OBS e clique em **Salvar e conectar**. |
| **Sem gravação** | Inicie uma gravação no OBS antes de pressionar o botão de marcação. |
| **Erro ao salvar** | Confira se a pasta de saída configurada tem permissão de escrita e espaço em disco. |

## Atualizar ou remover

**Atualizar:** feche o Ulanzi Studio, substitua a pasta do plugin pela versão mais recente e abra o aplicativo novamente. Você também pode executar `install-markers.ps1`. Os arquivos `.txt` ficam salvos fora da pasta do plugin e nunca são apagados.

**Remover:** retire a ação **Mark moment** dos seus botões, feche o Ulanzi Studio e exclua `com.ulanzi.obsrecordingmarkers.ulanziPlugin` da pasta `Plugins`.

## Compatibilidade e privacidade

Desenvolvido para o **Ulanzi D200X no Windows**. Outros dispositivos Ulanzi e macOS não foram testados. Não é necessário instalar Node.js separadamente para usar o plugin.

As configurações são armazenadas localmente pelo Ulanzi Studio. O plugin se conecta apenas ao servidor OBS configurado e à ponte local do Ulanzi Studio. Não possui analytics nem backend externo. Os logs de depuração do SDK são silenciados para que sua senha do OBS nunca seja gravada em logs ou nos arquivos de marcação. As conexões usam `ws://`.

## Limitações conhecidas

- **Latência:** os tempos refletem a resposta de `GetRecordStatus` do OBS (sujeitos à latência local do WebSocket, sem precisão de frame).
- **Reconexões ambíguas:** se a conexão com o OBS cair no meio de uma gravação e reconectar ainda gravando, a sessão anterior é preservada e uma nova sessão é iniciada para não misturar gravações diferentes.
- **Timeline do editor:** os tempos referenciam o arquivo original da gravação; cortes ou alterações de velocidade no editor podem alterar a correspondência na timeline editada.

## Desenvolvimento

| Caminho | Função |
| --- | --- |
| `com.ulanzi.obsrecordingmarkers.ulanziPlugin/plugin/obs-client.js` | Autenticação, conexão e `GetRecordStatus` do OBS WebSocket v5 |
| `com.ulanzi.obsrecordingmarkers.ulanziPlugin/plugin/sessions.js` | Identidade e ciclo de vida das sessões de gravação |
| `com.ulanzi.obsrecordingmarkers.ulanziPlugin/plugin/marker-store.js` | Persistência atômica serializada em `.txt` |
| `com.ulanzi.obsrecordingmarkers.ulanziPlugin/plugin/app.js` | Eventos do serviço Node.js Ulanzi e retorno visual do botão |
| `com.ulanzi.obsrecordingmarkers.ulanziPlugin/property-inspector/` | Interface de configuração do botão |
| `scripts/install-markers.ps1` | Instalador Windows |
| `scripts/package-markers.ps1` | Empacotamento da release em ZIP |
| `tests/markers.test.cjs` | Testes de protocolo, sessão e persistência |

Com Node.js instalado, execute:

```powershell
npm test
npm run build:markers
```

O build funciona no Windows e gera `dist/OBS-Recording-Markers-1.0.0.zip` e `dist/install-markers.ps1`.

## Contribuir

Issues e pull requests são bem-vindos. Informe dispositivo, versão do Windows, Ulanzi Studio, OBS e passos para reproduzir ao relatar um problema. Execute `npm test` antes de enviar alterações de comportamento.

## Licença

Apache 2.0. Inclui o [SDK oficial Ulanzi](https://github.com/UlanziTechnology/UlanziDeckPlugin-SDK) e `ws`; consulte os [avisos de terceiros](THIRD_PARTY_NOTICES.md). Utiliza o [protocolo OBS WebSocket v5](https://github.com/obsproject/obs-websocket/blob/master/docs/generated/protocol.md).

Plugin independente da comunidade para Ulanzi e OBS Studio.
