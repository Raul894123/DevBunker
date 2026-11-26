# DevBunker Complete Installation & Operations Manual

> **Scope:** Step-by-step instructions to download, deploy, operate, and scale your own sovereign **DevBunker** node - from a 2-minute single-binary launch for a small team to a 500-developer `PostgreSQL` organization deployment.

---

## 1. Option A: Download Prebuilt Single Binary (2 Minutes)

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

## 2. Option B: Docker Compose

```bash
git clone https://github.com/Raul894123/DevBunker.git
cd DevBunker/deploy
docker compose up -d --build
```
- Web UI, E2EE Relay & Git Smart HTTP: `http://localhost:8080`
- Built-in Git SSH Server: `ssh://git@localhost:2222`

---

## 3. Option C: Build From Source (1 Command)

Requires `Go 1.24+`, `Node.js 20+`, and `git`:

- **Windows:** `.\build.ps1`
- **Linux / macOS:** `chmod +x build.sh && ./build.sh`

---

## 4. First-Run Provisioning & Team Onboarding

1. **Initialize Owner Account:** Open `http://localhost:8080`. On an uninitialized node, DevBunker presents **`INITIALIZE BUNKER`**. Create your username and passphrase (hashed server-side via `Argon2id`). Your browser generates local `ECDSA P-256` & `ECDH P-256` keys and provisions `#general`, `git/core-repo`, and bare repository `core-repo.git`.
2. **Invite Teammates:** Click **`+ INVITE`** in the left `ROSTER` panel (or go to **`[03 // ACCESS & SSH]`**) to copy a `BUNKER-XXXXXXXX` token. Teammates select **`02 / JOIN INVITE`** on the login screen; your active client automatically wraps and shares channel epoch keys for their device public key.

---

## 5. E2EE Messenger & One-Click "Push to Repo"

Inside **`[01 // MESSENGER]`**:
- Click **`[+ CODE]`** to attach source code or a `.diff` patch to an encrypted message.
- Click **`RAW`** on any message row to verify the raw `AES-256-GCM` ciphertext and `ECDSA-P256` signature stored in SQLite/PostgreSQL.
- Click **`PUSH TO REPO ->`** on any code block in chat -> choose target repository, branch (`main` or a new feature branch), mode (`FILE` or `PATCH`), and commit message -> click **`COMMIT & SYNC ->`**. DevBunker atomically commits directly onto the bare repository and posts an encrypted **`[GIT // SYNC]`** card with **`INSPECT DIFF ->`**.

---

## 6. Using Git CLI & IDEs (Smart HTTP & Built-in SSH)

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

## 7. LAN / VPS HTTPS Reverse Proxy (Required for Non-Localhost Browsers)

Modern browsers restrict `window.crypto.subtle` (WebCrypto E2EE) to `localhost` or **`https://`**. When serving teammates over LAN IP or a public domain, place **Caddy** in front of port `8080`:

```caddyfile
# Public domain (automatic Let's Encrypt TLS) or internal LAN IP (with `tls internal`)
bunker.company.internal {
    tls internal
    reverse_proxy 127.0.0.1:8080
}
```

---

## 8. Scaling to 200-500+ Developers (`SQLite` -> `PostgreSQL`)

Migrate all users, E2EE keys, channels, repositories, and encrypted message history with cryptographic `SHA-256` verification in one command:

```bash
./devbunker db switch \
  --from "sqlite://./data/devbunker.db" \
  --to "postgres://devbunker:strongpass@10.0.0.15:5432/devbunker?sslmode=require"
```

Then set `driver = "postgres"` and `postgres_dsn = "..."` in `devbunker.toml` and restart `./devbunker serve`.
