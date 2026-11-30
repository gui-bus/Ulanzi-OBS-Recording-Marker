# OBS Recording Markers for Ulanzi

![OBS Recording Markers for Ulanzi project cover](docs/images/obs-recording-markers-cover.png)

[English](README.md) | [Portuguese](README.pt-BR.md)

Mark moments during your OBS recordings with a single press on your Ulanzi D200X. Locate mistakes, highlights, and review points quickly while editing long videos, without typing or switching windows.

The key only records timestamps. Your existing record and pause buttons continue to control OBS.

## Download and install

You need **Ulanzi Studio 3.0.11 or later** and **OBS with WebSocket v5 enabled**.

1. Download `OBS-Recording-Markers-1.0.0.zip` and extract it.
2. Fully close Ulanzi Studio, including its icon in the Windows system tray.
3. Press **Win + R**, paste this path, and press **Enter**:

   ```text
   %APPDATA%\Ulanzi\UlanziDeck\Plugins
   ```

4. Copy the extracted **`com.ulanzi.obsrecordingmarkers.ulanziPlugin`** folder into that `Plugins` folder.
5. Open Ulanzi Studio. Find **OBS Recording Markers** in the action list and drag **Mark moment** onto one or more empty keys.
6. Follow the OBS setup instructions below to connect the plugin.

The installed folder should contain `manifest.json` directly inside it:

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

Installation is done by copying the folder; this ZIP is not a Marketplace import package. All Node.js dependencies are already bundled — no `npm install` or separate Node.js installation is required.

### Install with PowerShell

Alternatively, place `install-markers.ps1` in the same folder as the ZIP. Close Ulanzi Studio, open PowerShell in that folder, and run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-markers.ps1
```

The script extracts and copies the plugin for you. When updating an existing installation, it also creates a timestamped backup. Reopen Ulanzi Studio afterward.

## Connect to OBS

The plugin supports English and Portuguese (Brazil). New keys start in English.

1. In OBS, open **Tools → WebSocket Server Settings**.
2. Enable the WebSocket server. Note the **server port** and **password** shown in its connection information.
3. Select the **Mark moment** key in Ulanzi Studio, choose **English** under **Language**, and enter:

   | Plugin field | Value |
   | --- | --- |
   | **OBS address** | `127.0.0.1` when OBS runs on the same computer |
   | **Port** | Your OBS WebSocket port, usually `4455` |
   | **WebSocket password** | Your OBS WebSocket password |
   | **Marker label** | Label saved when this key is pressed (e.g. `Review`, `Mistake`, `Highlight`) |
   | **Output folder** | Folder where `.txt` marker files are saved (defaults to `Documents\OBS Recording Markers`) |

4. Click **Save and connect**.
5. Start recording using OBS or your existing controls. Press your marker key whenever you want to log a moment.

Enter only a hostname or IP address in the address field, without `ws://` or a port. You can add multiple **Mark moment** keys with different labels (such as **Mistake** and **Highlight**); all keys targeting the same OBS server write to the same recording session file.

## Output file format

Each recording session produces a single plain-text `.txt` file ready to open in Notepad or any text editor:

```text
Recording markers
========================================
Video: E:/Playlog/2026-11-30 15-32-15.mkv
Session: c488ed21-ce20-4db5-9b13-7b11e5d14ee5

00:12:43 — Review
00:38:12 — Mistake
01:17:05 — Highlight
```

- Files are named `YYYY-MM-DD_HH-MM-SS_<sessionId>.txt` to avoid collisions.
- Every press writes atomically and flushes to disk before showing **Saved** on the key.
- When recording stops, OBS provides the final video path and the plugin updates the `Video:` line automatically.
- Click **Open output folder** in the key settings to open the folder directly.

## Key states

| Status | Display | Icon |
| --- | --- | --- |
| Ready | Your label (and session count) | Blue bookmark |
| Saved | `Saved` · `00:38:12` | Green checkmark |
| Not recording | `Not recording` | Red X |
| Disconnected | `Offline` | Red X |
| Incorrect password | `Invalid password` | Red X |
| Write error | `Save failed` | Red X |

The table above shows the English labels. Key messages follow the language selected for each key.

Pressing the key sends a fresh `GetRecordStatus` query to OBS and never starts, stops, or modifies the recording. If the recording is paused, the frozen OBS timestamp is saved with a `(Paused)` tag.

## Language and labels

Choose **English** or **Portuguese (Brazil)** in the key’s **Language** setting. The settings interface changes immediately. Click **Save and connect** to save the choice.

- Custom labels you type are preserved and never auto-translated when switching languages.
- Quick preset buttons (**Review**, **Mistake**, **Highlight**) fill the label field in the currently selected language.

## Troubleshooting

| Problem | Solution |
| --- | --- |
| The plugin is missing from the action list | Fully close and reopen Ulanzi Studio. Check that `manifest.json` is directly inside the installed plugin folder and that your Studio version is 3.0.11 or later. |
| The `Plugins` folder does not exist | Install and open Ulanzi Studio first, then check the path again. |
| **Offline** | Check that OBS is open, its WebSocket server is enabled, and the address and port match the OBS settings. |
| **Invalid password** | Copy the WebSocket password from OBS again and click **Save and connect**. |
| **Not recording** | Start recording in OBS before pressing the marker key. |
| **Save failed** | Check that the configured output folder is writable and not blocked by permissions or disk space. |

## Update or uninstall

**Update:** close Ulanzi Studio, replace the plugin folder with the one from the latest release, and reopen the app. You can also run `install-markers.ps1`. Existing `.txt` marker files are stored outside the plugin folder and are never deleted.

**Uninstall:** remove the **Mark moment** action from your keys, close Ulanzi Studio, and delete `com.ulanzi.obsrecordingmarkers.ulanziPlugin` from its `Plugins` folder.

## Compatibility and privacy

Built for the **Ulanzi D200X on Windows**. Other Ulanzi devices and macOS have not been tested. No separate Node.js installation is needed to use the plugin.

Connection settings are stored locally by Ulanzi Studio. The plugin connects only to your configured OBS server and the local Ulanzi Studio bridge. It has no analytics or external backend. SDK debug logs are silenced so your OBS password is never written to logs or marker files. Connections use `ws://`.

## Known limitations

- **Latency:** timestamps reflect the `GetRecordStatus` response from OBS (subject to local WebSocket latency, not frame-accurate).
- **Ambiguous reconnects:** if OBS disconnects mid-recording and reconnects while still recording, the previous session is preserved and a new tracking session is started so separate recordings are never mixed.
- **Editor timeline:** timestamps refer to the original recording file; cuts or speed changes in your video editor may shift timeline positions.

## Development

| Path | Purpose |
| --- | --- |
| `com.ulanzi.obsrecordingmarkers.ulanziPlugin/plugin/obs-client.js` | OBS WebSocket v5 authentication, connection, and `GetRecordStatus` |
| `com.ulanzi.obsrecordingmarkers.ulanziPlugin/plugin/sessions.js` | Shared recording session identity and lifecycle |
| `com.ulanzi.obsrecordingmarkers.ulanziPlugin/plugin/marker-store.js` | Serialized atomic `.txt` persistence |
| `com.ulanzi.obsrecordingmarkers.ulanziPlugin/plugin/app.js` | Ulanzi Node.js host events and key feedback |
| `com.ulanzi.obsrecordingmarkers.ulanziPlugin/property-inspector/` | Key settings interface |
| `scripts/install-markers.ps1` | Windows installer |
| `scripts/package-markers.ps1` | Release ZIP packaging |
| `tests/markers.test.cjs` | Protocol, session, and persistence tests |

With Node.js installed, run:

```powershell
npm test
npm run build:markers
```

The build runs on Windows and generates `dist/OBS-Recording-Markers-1.0.0.zip` and `dist/install-markers.ps1`.

## Contributing

Issues and pull requests are welcome. Include your device, Windows version, Ulanzi Studio version, OBS version, and steps to reproduce when reporting a bug. Run `npm test` before submitting behavior changes.

## License

Apache License 2.0. Includes the [official Ulanzi SDK](https://github.com/UlanziTechnology/UlanziDeckPlugin-SDK) and `ws`; see [third-party notices](THIRD_PARTY_NOTICES.md). Uses the [OBS WebSocket v5 protocol](https://github.com/obsproject/obs-websocket/blob/master/docs/generated/protocol.md).

An independent community plugin for Ulanzi and OBS Studio.
