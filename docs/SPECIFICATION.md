# DevBunker Technical Specification & Roadmap

This document defines the module structure, database schema, configuration format, API surface, and phased implementation plan for **DevBunker**.

---

## 1. Planned Repository Layout

```text
DevBunker/
├── cmd/
│   └── devbunker/              # CLI entrypoint: serve, init, db switch, backup, admin
├── internal/
│   ├── config/                 # TOML + ENV configuration loader & validator
│   ├── auth/                   # Session tokens, Argon2id, WebAuthn/Passkeys, OIDC (Enterprise)
│   ├── chat/                   # WebSocket hub, channel routing, E2EE envelope fan-out
│   ├── mls/                    # MLS (RFC 9420) KeyPackage store & epoch sequencing service
│   ├── git/                    # Bare repo manager, Git Smart HTTP, embedded Go SSH server
│   ├── bridge/                 # Code-Native Chat <-> Git commit & post-receive sync engine
│   ├── storage/                # Database abstraction layer + automatic migrations
│   │   ├── driver.go           # Unified repository interfaces
│   │   ├── sqlite/             # Pure-Go SQLite (WAL) implementation
│   │   ├── postgres/           # PostgreSQL (pgxpool) implementation
│   │   └── switcher/           # Live SQLite <-> PostgreSQL migration engine
│   └── blob/                   # Encrypted media chunk store (LocalFS & S3/MinIO)
├── web/                        # Embedded TypeScript + React (Vite) SPA
│   ├── src/
│   │   ├── crypto/             # Client-side MLS, X25519, Ed25519, XChaCha20 chunker
│   │   ├── features/chat/      # Messenger, voice recorder, media viewer, code cards
│   │   └── features/repos/     # Repo browser, commit history, inline diff viewer
│   └── embed.go                # Go //go:embed directive bundling production UI into binary
├── deploy/
│   ├── docker-compose.yml      # Turnkey Docker setup (SQLite or Postgres + MinIO profiles)
│   └── systemd/                # Linux systemd hardened service unit
└── docs/                       # Architecture, Cryptography, Specification & Admin Guides
```

---

## 2. Database Schema (Dialect-Agnostic Core)

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ USERS : "employs"
    ORGANIZATIONS ||--o{ CHANNELS : "owns"
    ORGANIZATIONS ||--o{ REPOSITORIES : "hosts"
    USERS ||--o{ DEVICES : "registers"
    USERS ||--o{ SSH_KEYS : "authenticates_git"
    DEVICES ||--o{ MLS_KEY_PACKAGES : "publishes"
    CHANNELS ||--o{ CHANNEL_MEMBERS : "includes"
    CHANNELS ||--o{ MLS_EPOCHS : "advances"
    CHANNELS ||--o{ ENCRYPTED_MESSAGES : "stores"
    REPOSITORIES ||--o{ CHANNELS : "linked_to"
    ENCRYPTED_MESSAGES ||--o{ ENCRYPTED_BLOBS : "references"

    USERS {
        uuid id PK
        string username UK
        string display_name
        bytes password_hash
        string role
        timestamp created_at
    }
    DEVICES {
        uuid id PK
        uuid user_id FK
        bytes ed25519_pub_key
        string label
        timestamp last_seen_at
    }
    CHANNELS {
        uuid id PK
        uuid org_id FK
        uuid linked_repo_id FK
        string slug
        string kind
        bigint current_mls_epoch
    }
    ENCRYPTED_MESSAGES {
        bigint seq_id PK
        uuid channel_id FK
        uuid sender_device_id FK
        bigint mls_epoch
        int cipher_suite
        bytes ciphertext_envelope
        timestamp created_at
    }
    ENCRYPTED_BLOBS {
        uuid id PK
        uuid uploader_id FK
        string sha256_ciphertext
        bigint total_bytes
        int chunk_count
        string storage_backend
        timestamp created_at
    }
    REPOSITORIES {
        uuid id PK
        uuid org_id FK
        string name
        string default_branch
        bool is_private
        timestamp updated_at
    }
```

---

## 3. Configuration Specification (`devbunker.toml`)

DevBunker generates a clean, self-documented `devbunker.toml` on `devbunker init`. Every field can also be overridden via `DEVBUNKER_*` environment variables.

```toml
[server]
host = "0.0.0.0"
http_port = 8443
domain = "bunker.internal.lan"
air_gapped = true                  # Strictly blocks any external network lookups (avatars, webhooks)

[git]
enabled = true
repos_dir = "./data/repos"
ssh_enabled = true
ssh_port = 2222
ssh_host_key = "./data/ssh/devbunker_ed25519"

[database]
# Instant switch: "sqlite" (2-50 devs) or "postgres" (50-500+ devs)
driver = "sqlite"
sqlite_path = "./data/devbunker.db"
postgres_dsn = "postgres://devbunker:secret@127.0.0.1:5432/devbunker?sslmode=require"
max_open_conns = 50

[media]
# Instant switch: "local" or "s3" (MinIO, Ceph, Garage, AWS S3)
driver = "local"
local_dir = "./data/blobs"
max_attachment_mb = 512
chunk_size_mb = 4

[media.s3]
endpoint = "https://minio.internal.lan:9000"
bucket = "devbunker-e2ee-blobs"
region = "us-east-1"

[security]
default_cipher_suite = "MLS_128_DHKEMX25519_CHACHA20POLY1305_SHA256_Ed25519"
require_signed_commits = false
registration_mode = "invite_only"  # "open" | "invite_only" | "admin_only"
```

---

## 4. Core API & Protocol Surface

### 4.1 Messenger & Crypto API (`/api/v1`)
- `POST /api/v1/auth/register` & `POST /api/v1/auth/login` - User authentication + device `Ed25519` registration.
- `POST /api/v1/mls/key-packages` & `GET /api/v1/mls/key-packages/{user_id}` - Upload & claim pre-keys for asynchronous group invitations.
- `POST /api/v1/channels/{id}/mls/commits` - Submit atomic MLS epoch transitions (`Add`, `Remove`, `Update`).
- `GET /api/v1/ws` - Multiplexed real-time WebSocket stream for E2EE messages, epoch updates, and Git sync notifications.
- `POST /api/v1/blobs/init`, `PUT /api/v1/blobs/{id}/chunks/{n}`, `POST /api/v1/blobs/{id}/complete` - Encrypted chunked media upload for photos, voice notes, and videos.

### 4.2 Git & Code-Native Bridge API
- `/:org/:repo.git/info/refs`, `git-upload-pack`, `git-receive-pack` - Standard Git Smart HTTP protocol.
- `ssh://git@<host>:2222/:org/:repo.git` - Built-in Go SSH Git server.
- `POST /api/v1/repos/{id}/chat-commit` - Explicit client-signed commit creation directly from a chat code block or patch.
- `GET /api/v1/repos/{id}/tree/{ref}/*path` & `GET /api/v1/repos/{id}/commits/{sha}` - Fast web code & diff inspection.

---

## 5. Phased Implementation Roadmap

### Phase 1 - Core Messenger + Code Snippets + DB Abstraction (MVP v0.1 - Complete)
- [x] Go single-binary server + `devbunker init`, `devbunker serve`, and `devbunker db switch` CLI.
- [x] Pluggable `StorageDriver` (`SQLite` WAL + `PostgreSQL`) with automated schema migrations & SHA-256 verified `db switch` command.
- [x] User accounts (`Argon2id`), invite-only team onboarding, device public identity & ECDH exchange keys.
- [x] Real-time client-side E2EE channels (`ECDH P-256 + HKDF-SHA256 + AES-256-GCM + ECDSA-SHA256`) with syntax/diff code snippet cards & raw ciphertext inspector.
- [x] Embedded React + TypeScript dark-mode web workspace + encrypted key vault backup export.

### Phase 2 - Local Git Forge & "Push from Chat" Magic (v0.2 - Complete)
- [x] Bare Git repository creation & management per team/channel.
- [x] Git Smart HTTP + built-in SSH server (`port 2222`) for standard `git clone / push / pull`.
- [x] **One-Click "Push to Repo"** directly from chat code blocks & patches into target branches.
- [x] Automatic `[GIT // SYNC]` interactive commit cards in linked channels + WebSocket push notifications.
- [x] Web repository file browser, branch selector & commit unified diff viewer.

### Phase 3 - Encrypted Rich Media: Photos, Voice & Video (v0.4 - Complete)
- [x] Pluggable `BlobStore` (`LocalFS` + pure-Go AWS SigV4 `S3 / MinIO`) with `4 MB` AEAD chunking.
- [x] Built-in encrypted **Voice Messages** (WebM/Opus recorder + live waveform + interactive seekable 1x/1.5x/2x player).
- [x] Encrypted **Photo & Screenshot** sharing (paste via `Ctrl+V`, client-side EXIF stripping via Canvas, instant encrypted preview + fullscreen lightbox).
- [x] Chunk-by-chunk AEAD decryption & streaming playback for **Video** attachments & screen recordings.

### Phase 4 - Organization Scale (200 - 500+ Developers) & v1.0 Release
- [ ] Full **MLS (RFC 9420)** binary ratchet tree group management with instant employee offboarding (`Remove` epoch rotation).
- [ ] Pull Requests with inline code review comments mirrored as encrypted chat threads.
- [ ] Role-Based Access Control (RBAC), Teams, SSO (`OIDC` / `LDAP`), and tamper-evident audit logs.
- [ ] Cross-platform Desktop App (`Tauri`) + PWA mobile support + signed reproducible builds.
