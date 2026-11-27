# DevBunker Wiki

**DevBunker** is an open-source, self-hosted **End-to-End Encrypted (E2EE) Team Messenger** fused with an embedded **Local Git Forge** inside a single lightweight binary (`Go` + embedded `React` UI) and native **Desktop App (`Windows`, `macOS`, `Linux`)**.

Built for engineering teams of **2 to 500+ developers** who want source code, encrypted voice notes, screenshots, streaming video, and daily standups running completely under their own control - with zero creator telemetry and dual `MIT OR Apache-2.0` licensing.

---

![DevBunker Live Demo](https://raw.githubusercontent.com/Raul894123/DevBunker/main/assets/demo.gif)

---

## Navigation

| Section | English | На русском |
| :--- | :--- | :--- |
| **Desktop Installers (Win / Mac / Linux)** | [Desktop Guide: Windows, macOS & Linux](Desktop-Windows-macOS-Linux) | [Полная инструкция на русском](Russian-Full-Guide) |
| **Git Server (HTTP / SSH / Push to Repo)** | [Git Forge: Smart HTTP, SSH & Push from Chat](Git-Forge-HTTP-and-SSH) | [Git по HTTP/SSH и Push из чата](Russian-Full-Guide#git-http-ssh) |
| **Scaling (`SQLite` -> `Postgres`, `S3`)** | [Architecture, DB Switcher & S3 Storage](Architecture-and-Storage) | [Масштабирование: PostgreSQL и S3](Russian-Full-Guide#scaling) |
| **Zero-Knowledge Encryption** | [E2EE Cryptography & Media Chunking](E2EE-Cryptography) | [Как работает E2EE-шифрование](Russian-Full-Guide#security) |

---

## Quick Download Matrix (Desktop & Server)

Download prebuilt installers and binaries from **[GitHub Releases](https://github.com/Raul894123/DevBunker/releases)**:

| Platform | Package / Artifact | Architecture | Notes |
| :--- | :--- | :--- | :--- |
| **Windows 10/11** | `DevBunker-Setup-windows-x64.exe` | `x64` | NSIS Installer + System Tray + Embedded Server |
| **macOS (Apple Silicon M1/M2/M3/M4)** | `DevBunker-Desktop-macos-arm64.dmg` | `arm64` | Native Apple Silicon DMG + Retina Menu Bar Tray |
| **macOS (Intel)** | `DevBunker-Desktop-macos-x64.dmg` | `x64` | Intel Mac DMG + Retina Menu Bar Tray |
| **Linux Desktop** | `DevBunker-Desktop-linux-x86_64.AppImage` | `x86_64` | Portable AppImage + Bundled Server |
| **Headless Server CLI** | `devbunker-{os}-{arch}` | `amd64` / `arm64` | Single ~16 MB binary (`./devbunker init && ./devbunker serve`) |

> [!TIP]
> **macOS First-Launch Tip:** Open-source `.dmg` builds are ad-hoc signed without a paid Apple Developer notarization fee. If macOS displays *"DevBunker is damaged"* or *"Unidentified developer"*, drag `DevBunker.app` into `/Applications` and run once in Terminal:
> ```bash
> xattr -cr /Applications/DevBunker.app
> ```

---

## 60-Second Quickstart

### Desktop Client (No Terminal Required)
1. Install **`DevBunker Desktop`** for Windows, macOS, or Linux.
2. Launch it - the embedded encrypted Go server starts silently in the background with zero console windows.
3. Create your **`OWNER`** account (`INITIALIZE BUNKER`), copy an invite token (`BUNKER-XXXXXXXX`), and switch between **`[NODE: LOCAL]`** (personal/host node) and **`[NODE: REMOTE]`** (shared team URL) anytime.

### Server CLI (VPS / Office Box / Air-Gapped LAN)
```bash
./devbunker init
./devbunker serve --port 8080
```
Open `http://localhost:8080` (or reverse-proxy with HTTPS/TLS via Caddy for LAN & internet teammates).
