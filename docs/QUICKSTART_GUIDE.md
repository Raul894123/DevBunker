# DevBunker Complete Installation & Operations Manual

> **Scope:** Step-by-step instructions to download, deploy, operate, and scale your own sovereign **DevBunker** node - from a 2-minute single-binary launch for a small team to a 500-developer `PostgreSQL` organization deployment.

---

## 1. Option A: DevBunker Desktop Installer (Recommended)

No terminal required! DevBunker Desktop bundles the full Go server inside a native dark frameless window and keeps it running silently in the background tray (Windows notification area, macOS Menu Bar & Dock).

1. Download your OS installer from **[GitHub Releases](https://github.com/Raul894123/DevBunker/releases)**:
   - **Windows (`x64`):** `DevBunker-Setup-windows-x64.exe`
   - **macOS Apple Silicon (`arm64`):** `DevBunker-Desktop-macos-arm64.dmg`
   - **macOS Intel (`x64`):** `DevBunker-Desktop-macos-x64.dmg`
   - **Linux (`x86_64`):** `DevBunker-Desktop-linux-x86_64.AppImage`
2. Install and launch **DevBunker**:
   - **macOS Gatekeeper tip:** Open-source `.dmg` builds are ad-hoc signed. After dragging `DevBunker.app` into `/Applications`, run `xattr -cr /Applications/DevBunker.app` once if macOS blocks the first launch.
   - Closing (`X`) minimizes to the tray / Menu Bar with an active green status indicator so teammates stay connected.
   - Right-click the tray / Menu Bar icon to open the window, copy your node URL, open your server data folder (`%APPDATA%\DevBunker\server-data` on Windows, `~/Library/Application Support/DevBunker/server-data` on macOS), enable **Auto-Start**, or **Quit & Stop Server**.
   - Click **`[NODE: LOCAL]`** in the top titlebar anytime to switch between your embedded local server and a **`[NODE: REMOTE]`** team server URL.

---

## 2. Option B: Headless Single Binary (Linux / Windows Server)

Everything (embedded web workspace, E2EE WebSocket relay, `SQLite` engine, and Git HTTP/SSH server) ships in **one static binary (~16 MB)**. Only standard `git` needs to be present on your host PATH for repository operations.

### Windows (PowerShell)
1. Download `devbunker-windows-amd64.exe` from **[GitHub Releases](https://github.com/Raul894123/DevBunker/releases)** into a dedicated folder (e.g. `C:\DevBunker\devbunker.exe`).
2. Run:
```powershell
.\devbunker.exe init
.\devbunker.exe serve
```
3. Open **http://localhost:8080** in your browser. *(Use `--port 8088` if port `8080` is already in use.)*

### Linux & macOS
```bash
mkdir -p ~/devbunker && cd ~/devbunker
curl -LO https://github.com/Raul894123/DevBunker/releases/latest/download/devbunker-linux-amd64
mv devbunker-linux-amd64 devbunker && chmod +x devbunker

./devbunker init
./devbunker serve
```
Open **http://localhost:8080**.

---

## 3. Option C: Docker Compose

```bash
git clone https://github.com/Raul894123/DevBunker.git
cd DevBunker/deploy
docker compose up -d --build
```
- Web UI, E2EE Relay & Git Smart HTTP: `http://localhost:8080`
- Built-in Git SSH Server: `ssh://git@localhost:2222`

---

## 4. Option D: Build From Source (Desktop Installer & Server)

Requires `Go 1.24+`, `Node.js 20+`, `Python 3`, and `git`:

- **Windows Desktop `Setup.exe`:** `.\build-desktop.ps1` (outputs `dist\DevBunker-Setup-0.6.0.exe`)
- **macOS Desktop `.dmg` & `.zip`:** `chmod +x build-macos.sh && ./build-macos.sh` (or `--all` for both `arm64` & `x64`, outputs into `dist/`)
- **Windows Server CLI:** `.\build.ps1`
- **Linux / macOS Server CLI:** `chmod +x build.sh && ./build.sh`

---

## 5. First-Run Provisioning & Team Onboarding

1. **Initialize Owner Account:** Open `http://localhost:8080`. On an uninitialized node, DevBunker presents **`INITIALIZE BUNKER`**. Create your username and passphrase (hashed server-side via `Argon2id`). Your browser generates local `ECDSA P-256` & `ECDH P-256` keys and provisions `#general`, `git/core-repo`, and bare repository `core-repo.git`.
2. **Invite Teammates:** Click **`+ INVITE`** in the left `ROSTER` panel (or go to **`[03 // ACCESS & SSH]`**) to copy a `BUNKER-XXXXXXXX` token. Teammates select **`02 / JOIN INVITE`** on the login screen; your active client automatically wraps and shares channel epoch keys for their device public key.

---

## 6. E2EE Messenger & One-Click "Push to Repo"

Inside **`[01 // MESSENGER]`**:
- Click **`[MIC]`** to record an E2EE voice note with live waveform, seekable playback, and `1X/1.5X/2X` speed toggle.
- Click **`[+ MEDIA]`** (or press **`Ctrl+V`** with a screenshot) to strip EXIF metadata locally, encrypt into `4 MB` `AES-256-GCM` chunks (`LocalFS` or `S3/MinIO`), and share photos, videos, and files.
- Click **`[+ CODE]`** to attach source code or a `.diff` patch to an encrypted message.
- Click **`RAW`** on any message row to verify the raw `AES-256-GCM` ciphertext and `ECDSA-P256` signature stored in SQLite/PostgreSQL.
- Click **`PUSH TO REPO ->`** on any code block in chat -> choose target repository, branch (`main` or a new feature branch), mode (`FILE` or `PATCH`), and commit message -> click **`COMMIT & SYNC ->`**. DevBunker atomically commits directly onto the bare repository and posts an encrypted **`[GIT // SYNC]`** card with **`INSPECT DIFF ->`**.

---

## 7. Using Git CLI & IDEs (Smart HTTP & Built-in SSH)

Open **`[02 // GIT FORGE]`** to create bare repositories, inspect files/commits/diffs, or clone into VS Code / JetBrains / terminal:

- **Smart HTTP Clone & Push** (authenticate with your DevBunker username + password):
  ```bash
  git clone http://localhost:8080/git/core-repo.git
  ```
- **Built-in SSH Clone & Push** (add your `~/.ssh/id_ed25519.pub` key in **`[03 // ACCESS & SSH]`** first):
  ```bash
  git clone ssh://git@localhost:2222/core-repo.git
  ```

---

## 8. LAN / VPS HTTPS Reverse Proxy (Required for Non-Localhost Browsers)

Modern browsers restrict `window.crypto.subtle` (WebCrypto E2EE) to `localhost` or **`https://`**. When serving teammates over LAN IP or a public domain, place **Caddy** in front of port `8080`:

```caddyfile
# Public domain (automatic Let's Encrypt TLS) or internal LAN IP (with `tls internal`)
bunker.company.internal {
    tls internal
    reverse_proxy 127.0.0.1:8080
}
```

---

## 9. Scaling to 200-500+ Developers (`SQLite` -> `PostgreSQL`)

Migrate all users, E2EE keys, channels, repositories, and encrypted message history with cryptographic `SHA-256` verification in one command:

```bash
./devbunker db switch \
  --from "sqlite://./data/devbunker.db" \
  --to "postgres://devbunker:strongpass@10.0.0.15:5432/devbunker?sslmode=require"
```

Then set `driver = "postgres"` and `postgres_dsn = "..."` in `devbunker.toml` and restart `./devbunker serve`.
