# DevBunker Self-Hosting & Quickstart Guide

> **Note:** DevBunker is currently in active initial development (Phase 1 MVP). This guide documents the target deployment workflows designed into the CLI and configuration architecture.

---

## 1. Choosing Your Deployment Profile

DevBunker is engineered so you never have to re-architect your tools as your team grows:

- **Small Team (2 - 25 developers):** Download a single binary, run `devbunker init && devbunker serve`. Uses embedded `SQLite` (WAL mode) and local disk storage. Zero external dependencies.
- **Medium / Enterprise Team (50 - 500+ developers):** Deploy via Docker Compose or Linux `systemd` connected to `PostgreSQL` and `S3 / MinIO` object storage for terabytes of encrypted voice, photo, and video history.

---

## 2. Option A: Single Binary Setup (2 Minutes)

Ideal for a home server, office mini-PC, Raspberry Pi, or cloud VPS.

```bash
# 1. Create a directory for your bunker
mkdir -p ~/devbunker && cd ~/devbunker

# 2. Generate default config (devbunker.toml) and SSH host keys
./devbunker init

# 3. Launch the server (Web UI + E2EE Relay + Git HTTP/SSH)
./devbunker serve
```

Open `https://localhost:8443` in your browser to create the first administrator account and generate your local E2EE device keys.

---

## 3. Option B: Docker Compose (Production Ready)

```yaml
services:
  devbunker:
    image: ghcr.io/raul894123/devbunker:latest
    container_name: devbunker
    restart: unless-stopped
    ports:
      - "8443:8443"   # Web UI, E2EE WebSocket Relay & Git HTTPS
      - "2222:2222"   # Built-in Git SSH Server
    volumes:
      - ./data:/var/lib/devbunker
    environment:
      - DEVBUNKER_DATABASE_DRIVER=sqlite
      - DEVBUNKER_MEDIA_DRIVER=local
```

Start in the background:

```bash
docker compose up -d
```

---

## 4. Scaling Up: Instant Database & Media Storage Switching

Started on a small laptop with `SQLite`, and now your company has 300 developers? Switch engines without losing a single repository or encrypted chat message:

### Step 1: Migrate Database (`SQLite` -> `PostgreSQL`)
```bash
./devbunker db switch \
  --from "sqlite://./data/devbunker.db" \
  --to "postgres://devbunker:strongpass@10.0.0.15:5432/devbunker?sslmode=require"
```

### Step 2: Update `devbunker.toml`
```toml
[database]
driver = "postgres"
postgres_dsn = "postgres://devbunker:strongpass@10.0.0.15:5432/devbunker?sslmode=require"

[media]
driver = "s3"

[media.s3]
endpoint = "https://minio.internal.company:9000"
bucket = "devbunker-encrypted-media"
```

Restart `devbunker` - all users, repositories, SSH keys, and E2EE channels resume immediately.

---

## 5. Air-Gapped / Offline LAN Mode

For defense, hardware, game studios, or strict R&D labs without internet access:
1. Copy the `devbunker` binary onto the internal LAN machine via USB.
2. Set `air_gapped = true` in `devbunker.toml`.
3. Point team workstations to `https://192.168.1.50:8443` and `ssh://git@192.168.1.50:2222`.
4. DevBunker makes **zero** external DNS queries, CDN requests, or update checks.

---

## 6. Backups & Disaster Recovery

- **Server Backup:** Run `./devbunker backup create --out /backups/bunker-2026-11-26.tar.zst` to capture a consistent snapshot of the database, bare Git repositories, and encrypted media blobs.
- **Client Key Recovery:** Remember that chat and media are End-to-End Encrypted. Each developer is prompted on setup to save an `Argon2id`-encrypted Recovery Kit (24-word mnemonic or encrypted keyfile) so they can restore chat history if they lose their laptop.
