# DevBunker System Architecture

> **Design Philosophy:** One self-contained binary that scales from a 3-person indie team on a Raspberry Pi to a 500-developer engineering organization on bare metal or Kubernetes - with zero external cloud dependencies and zero creator control.

---

## 1. Core Architectural Pillars

1. **100% Sovereign Self-Hosting:** Every DevBunker node is completely autonomous. There is no central registry, no license server, no outbound telemetry, and no cloud relay controlled by the project creator. Works seamlessly on the public internet, behind corporate VPNs, or inside fully air-gapped LAN environments.
2. **Messenger-First, Code-Native Workflow:** Unlike bolted-on integrations between separate Git and chat servers, DevBunker treats encrypted team communication and Git repositories as first-class citizens inside a single runtime. Code snippets, patches, and files shared in chat can be committed directly to a repository branch in one click, while `git push` events stream back into encrypted project channels as interactive cards.
3. **Single Binary Distribution:** The Go backend compiles into a single static executable (~20-25 MB) with the React/TypeScript web client embedded directly via Go's `embed.FS`.
4. **Instant Storage & Database Elasticity:** Clean internal driver interfaces allow switching between `SQLite` (zero-config default) and `PostgreSQL` (high-concurrency cluster), as well as `Local Disk` and `S3-compatible Object Storage` (MinIO, Ceph, AWS S3), via a single configuration setting - backed by a built-in data migration CLI.
5. **End-to-End Encrypted (E2EE) Communication:** All chat messages, code snippets in chat, photos, voice notes, and video streams are encrypted on the client device before touching the network.

---

## 2. High-Level Topology

```mermaid
flowchart TB
    subgraph Clients["Developer Clients (Zero-Knowledge Trust Boundary)"]
        WebUI["Web App / PWA (TypeScript + React + MLS)"]
        Desktop["Desktop App (Tauri Shell - Planned)"]
        GitCLI["Standard Git CLI & IDEs (SSH & HTTPS)"]
    end

    subgraph Node["DevBunker Server (Single Static Go Binary)"]
        Router["HTTP/3 & TLS Router + Embedded SPA Host"]
        WSRelay["Real-Time WebSocket E2EE Relay"]
        MLSDelivery["MLS KeyPackage & Epoch Delivery Service"]
        GitEngine["Embedded Git Forge (Smart HTTP + Go SSH)"]
        SyncBridge["Code-Native Sync Bridge (Chat <-> Git)"]
        DBLayer["Database Abstraction Layer"]
        BlobLayer["Encrypted Blob Abstraction Layer"]
    end

    subgraph Storage["Pluggable Persistence Backends"]
        SQLite[("SQLite WAL (Default: 2-50 Devs)")]
        Postgres[("PostgreSQL 15+ (Scale: 50-500+ Devs)")]
        LocalFS[("Local Filesystem (Git Repos + Chunks)")]
        S3Store[("S3 / MinIO (Encrypted Media Chunks)")]
    end

    WebUI <-->|"TLS 1.3 + E2EE WebSockets"| WSRelay
    WebUI <-->|"HTTPS REST"| Router
    Desktop <-->|"TLS 1.3 + E2EE WebSockets"| WSRelay
    GitCLI <-->|"SSH (Port 2222) / HTTPS"| GitEngine

    Router --> MLSDelivery
    Router --> SyncBridge
    WSRelay <--> MLSDelivery
    SyncBridge <--> GitEngine
    SyncBridge <--> WSRelay

    MLSDelivery --> DBLayer
    WSRelay --> DBLayer
    GitEngine --> DBLayer
    WSRelay --> BlobLayer

    DBLayer -.->|"driver = sqlite"| SQLite
    DBLayer -.->|"driver = postgres"| Postgres
    BlobLayer -.->|"store = local"| LocalFS
    BlobLayer -.->|"store = s3"| S3Store
    GitEngine --> LocalFS
```

---

## 3. Subsystem Deep Dive

### 3.1 Real-Time E2EE Messenger Relay (`internal/chat`)
- Maintains persistent, low-overhead multiplexed WebSocket connections capable of serving 500+ concurrent developers inside under 100 MB of server RAM.
- Acts strictly as an **untrusted delivery service** for chat payloads: the server validates authentication tokens, channel membership, rate limits, and MLS epoch ordering, then persists and fans out opaque ciphertext envelopes.
- Supports channels linked to repositories (`#repo-core`), general team rooms, threaded replies on specific commits or lines of code, and direct messages (1:1).

### 3.2 Code-Native Git Forge & Chat Bridge (`internal/git` + `internal/bridge`)
- **Embedded SSH Server:** Built with `golang.org/x/crypto/ssh` so administrators never have to expose or reconfigure the host OS OpenSSH daemon. Developers authenticate with standard `Ed25519` SSH keys.
- **Smart HTTP Transport:** Full support for standard `git clone`, `git fetch`, and `git push` over HTTPS using personal access tokens or session credentials.
- **Signature Workflow - "Push from Chat":**

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Developer (Client)
    participant Chat as E2EE Channel (#core-dev)
    participant API as DevBunker Bridge API
    participant Git as Bare Git Repository

    Dev->>Chat: Sends code snippet / patch (E2EE encrypted for group)
    Note over Dev,Chat: Team discusses snippet via text & encrypted voice notes
    Dev->>Dev: Clicks "Push to Repo" (selects repo, target branch, commit msg)
    Dev->>Dev: Client decrypts selected snippet locally & signs commit (Ed25519)
    Dev->>API: POST /api/v1/repos/{repo}/chat-commit (signed tree/patch)
    API->>Git: Applies atomic commit to target branch (or creates PR branch)
    Git-->>API: Returns new Commit SHA + Diff stats
    API-->>Dev: Returns signed Commit receipt
    Dev->>Chat: Broadcasts E2EE interactive [GIT SYNC] card with SHA & inline diff link
```

### 3.3 Pluggable Database Abstraction (`internal/storage`)
To guarantee effortless setup for tiny teams and rock-solid reliability for 500-person companies, business logic never writes raw dialect-specific SQL directly:
- **Unified Store Interface:** Clean domain repositories (`UserStore`, `ChannelStore`, `MessageStore`, `MLSStore`, `RepoStore`, `AuditStore`) wrap transactional operations.
- **SQLite Engine (Pure Go, No CGO):** Configured out of the box with `journal_mode=WAL`, `synchronous=NORMAL`, `busy_timeout=5000`, and strict foreign keys. Handles 2-50 developers effortlessly in a single file (`data/devbunker.db`).
- **PostgreSQL Engine (`pgxpool`):** Production connection pooling, advisory locks for serialized MLS epoch transitions, and horizontal read readiness for 200-500+ developers.
- **One-Command Engine Switcher:** When a small team outgrows SQLite, running:
  ```bash
  devbunker db switch --from sqlite://./data/devbunker.db --to postgres://user:pass@db:5432/devbunker
  ```
  streams all tables, sequences, and encrypted message history into PostgreSQL with cryptographic row-count and SHA-256 integrity verification.

### 3.4 Pluggable Encrypted Media Store (`internal/blob`)
Voice messages, high-resolution screenshots, architecture photos, and screen-recording videos quickly consume storage:
- Every media file is split on the client into `4 MB` chunks and encrypted with `XChaCha20-Poly1305` before upload.
- `BlobStore` exposes a simple streaming interface (`PutChunk`, `GetChunk`, `DeleteObject`, `PresignChunk`) implemented by:
  - **`local` driver:** Content-addressed directory tree on local disk (`data/blobs/aa/bb/<hash>`).
  - **`s3` driver:** Streams encrypted chunks directly to MinIO, Ceph, Garage, or AWS S3 using presigned URLs or server-proxied streams.

---

## 4. Scaling Profiles (2 to 500+ Developers)

| Team Size | Recommended Setup | Database | Media Storage | Typical Server Specs |
| :--- | :--- | :--- | :--- | :--- |
| **Micro / Indie (2 - 25 devs)** | Single binary `./devbunker serve` | `SQLite` (WAL) | Local Disk | 1 vCPU, 512 MB - 1 GB RAM, SSD |
| **Growing Studio (25 - 100 devs)** | Docker Compose on VPS / Office Box | `PostgreSQL` | Local NVMe or MinIO | 2-4 vCPU, 4 GB RAM, NVMe RAID |
| **Mid / Enterprise (100 - 500+ devs)** | Dedicated Linux Host / K8s | Managed / HA `PostgreSQL` | `S3` / `MinIO` Cluster | 4-8 vCPU, 8-16 GB RAM, S3 Bucket |
