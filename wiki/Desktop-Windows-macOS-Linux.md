# DevBunker Desktop: Windows, macOS & Linux

**DevBunker Desktop** wraps the React workspace and full embedded Go server (`devbunker-server`) inside an Electron tactical shell. Teammates do not need a browser tab or terminal to run a node or connect to a team server.

---

## 1. Windows (`x64` NSIS Installer)

1. Download **`DevBunker-Setup-windows-x64.exe`** from **[GitHub Releases](https://github.com/Raul894123/DevBunker/releases)**.
2. Run the wizard and launch **DevBunker**.
3. **Background Tray & Auto-Start:**
   - Clicking `X` in the top-right window bar keeps the embedded server alive and minimizes to the Windows notification tray (`Show hidden icons`) with a phosphor-green indicator (amber when connected to a `[NODE: REMOTE]` server).
   - Right-click the tray icon to open the window, copy your node URL, open `%APPDATA%\DevBunker\server-data` (SQLite database, SSH keys, and bare Git repositories), toggle **Auto-Start with Windows**, or **Quit & Stop Server**.

### Build Windows Installer from Source
Requires `Go 1.24+`, `Node.js 20+`, `Python 3`, and `Git`:
```powershell
git clone https://github.com/Raul894123/DevBunker.git
cd DevBunker
.\build-desktop.ps1
```
Output: `dist\DevBunker-Setup-0.5.0.exe`.

---

## 2. macOS (`Apple Silicon arm64` & `Intel x64`)

DevBunker Desktop ships native macOS builds for both **Apple Silicon (M1/M2/M3/M4)** and **Intel Macs**:
- **`DevBunker-Desktop-macos-arm64.dmg`** - Apple Silicon (`arm64`)
- **`DevBunker-Desktop-macos-x64.dmg`** - Intel (`x86_64`)

### Installing `.dmg` on macOS
1. Open the `.dmg` matching your Mac chip (`Apple menu -> About This Mac` to check `Apple M*` vs `Intel`).
2. Drag **DevBunker.app** into **`Applications`**.
3. **Clear Gatekeeper Quarantine (unsigned open-source build):**
   Open **Terminal.app** and run once:
   ```bash
   xattr -cr /Applications/DevBunker.app
   ```
   *(You only need to do this once per download, because DevBunker does not pay Apple \$99/year for Developer ID notarization.)*
4. Launch **DevBunker** from Spotlight or Applications.

### macOS Integration Details
- **Menu Bar Status Icon:** Lives in the top-right macOS Menu Bar (`18pt @2x Retina`) with quick actions to restore the window, copy the active URL, open `~/Library/Application Support/DevBunker/server-data`, enable **Launch at Login (`--hidden`)**, or quit completely (`Cmd+Q`).
- **Dock Activation:** Closing the window (`X` button) leaves the background server alive; clicking the DevBunker Dock icon brings the window back immediately.
- **Microphone Access:** Pressing `[MIC]` to record an E2EE Opus voice note triggers macOS's native microphone permission dialog cleanly via `NSMicrophoneUsageDescription`.

### Build macOS `.dmg` Locally on Your Mac
Since you can compile directly on Apple hardware without waiting for CI:
```bash
git clone https://github.com/Raul894123/DevBunker.git
cd DevBunker
chmod +x build-macos.sh
./build-macos.sh        # builds native DMG + ZIP for your Mac (arm64 or x64)
# or build both architectures:
./build-macos.sh --all
```
Output inside `dist/`:
- `dist/DevBunker-Desktop-macos-arm64.dmg` / `.zip`
- `dist/DevBunker-Desktop-macos-x64.dmg` / `.zip`

---

## 3. Linux (`x86_64 AppImage`)

1. Download **`DevBunker-Desktop-linux-x86_64.AppImage`** from **[Releases](https://github.com/Raul894123/DevBunker/releases)**.
2. Make it executable and launch:
   ```bash
   chmod +x DevBunker-Desktop-linux-x86_64.AppImage
   ./DevBunker-Desktop-linux-x86_64.AppImage
   ```
3. Server data is stored in `~/.config/DevBunker/server-data`.

---

## 4. `[NODE: LOCAL]` vs `[NODE: REMOTE]` Switcher

Click **`[NODE: LOCAL]`** in the top bar anytime:
- **`LOCAL EMBEDDED NODE`:** Runs `devbunker-server` on your machine (`http://127.0.0.1:8080`, automatically picking a free port if `8080` is busy). Ideal for trying DevBunker solo, offline work, or hosting for a small LAN team.
- **`REMOTE TEAM BUNKER`:** Turns DevBunker Desktop into a pure dedicated client pointing at your company's server URL (`https://bunker.company.com` or LAN address). When switched to `REMOTE`, the local embedded server stops automatically to save RAM.
