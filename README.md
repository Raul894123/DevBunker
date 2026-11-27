<div align="center">

# DevBunker

### Self-Hosted E2EE Team Messenger & Local Git Forge in a Single Binary

<sub>Built for teams of 2 to 500+ developers - your server, your keys, zero creator control.</sub>

<br /><br />

[![License: MIT OR Apache-2.0](https://img.shields.io/badge/LICENSE-MIT%20OR%20APACHE--2.0-10B981?style=for-the-badge&labelColor=0F172A)](LICENSE-MIT)
[![Encryption: MLS E2EE](https://img.shields.io/badge/CRYPTO-MLS%20%2F%20X25519%20E2EE-8B5CF6?style=for-the-badge&labelColor=0F172A)](docs/CRYPTOGRAPHY.md)
[![Runtime: Single Binary](https://img.shields.io/badge/STACK-GO%20%2B%20REACT%20SINGLE%20BINARY-06B6D4?style=for-the-badge&labelColor=0F172A)](docs/ARCHITECTURE.md)
[![Database: SQLite & Postgres](https://img.shields.io/badge/DB-SQLITE%20%3C--%3E%20POSTGRESQL-3B82F6?style=for-the-badge&labelColor=0F172A)](docs/SPECIFICATION.md)
[![Privacy: Zero Telemetry](https://img.shields.io/badge/TELEMETRY-ZERO%20CLOUD%20LOCK--IN-F59E0B?style=for-the-badge&labelColor=0F172A)](SECURITY.md)

<br />

**[English](README.md)** | **[Русский](README.ru.md)** | **[Wiki](https://github.com/Raul894123/DevBunker/wiki)** | **[Download Releases](https://github.com/Raul894123/DevBunker/releases)** | **[Full Manual (EN)](docs/QUICKSTART_GUIDE.md)** | **[Инструкция (RU)](docs/MANUAL.ru.md)**

[**Why DevBunker?**](#why-devbunker) - [**Workspace Preview**](#code-native-workspace-preview) - [**Architecture**](#system-architecture) - [**E2EE Security**](#cryptography-built-for-decades) - [**Quickstart**](#quickstart-target-cli--docker) - [**Roadmap**](#project-roadmap)

---

**DevBunker** is an open-source, self-hosted **End-to-End Encrypted (E2EE) Team Messenger** fused with a **Local Git Forge** inside a single lightweight executable.
Built for sovereign teams of **2 to 500+ developers** who want their code, voice notes, photos, videos, and engineering discussions on **their own hardware** - never inside someone else's cloud.

</div>

> [!IMPORTANT]
> **Sovereign Autonomy Guarantee:** The creator of DevBunker has **zero control, zero visibility, and zero access** to your server. There are no central accounts, no telemetry pings, and no license checks. Unplug the internet cable and your team keeps shipping on local LAN.

---

## Why DevBunker?

Today, private engineering teams face a painful choice: upload proprietary source code and internal chats to massive third-party clouds, or spend days gluing together separate Git servers, chat servers, SSO providers, and fragile webhook bots.

**DevBunker puts the entire loop in one armored box:**

| Capability | Cloud SaaS (GitHub + Slack/TG) | DIY Stack (Gitea + Matrix) | **DevBunker** |
| :--- | :---: | :---: | :---: |
| **100% Local / Air-Gap Ready** | No | Partial | **Yes (Single Binary)** |
| **Creator / Vendor Lock-In** | High | None | **Zero (`MIT OR Apache-2.0`)** |
| **Built-in E2EE Chat (Text, Voice, Photo, Video)** | No | Separate server | **Built-in (`MLS RFC 9420`)** |
| **One-Click "Push Code from Chat to Repo"** | No | No | **Native First-Class Flow** |
| **Live Commit & Diff Cards in Chat** | Bot plugins | Webhook setup | **Zero-Config Built-In** |
| **Scales from 3 Devs (`SQLite`) to 500+ (`Postgres`)** | Paid per-seat | Heavy ops | **1-Line Config + `db switch`** |

---

## Code-Native Workspace Preview

<div align="center">
  <img src="assets/demo.gif" alt="DevBunker Live Demo" width="100%" />
</div>

<details>
<summary><b>Click to inspect static "Push to Repo" interface diagram</b></summary>
<br />
<img src="assets/ui-preview.svg" alt="DevBunker UI Preview" width="100%" />
</details>

### Signature Features

- **Messenger-First Engineering Hub:** Channels linked directly to repositories, branches, and commits. Send syntax-highlighted patches, encrypted **voice messages** with waveforms, **photos/screenshots** (with automatic EXIF GPS stripping), and **streaming videos**.
- **One-Click "Push to Repo" Magic:** Drop a snippet or fix into chat -> review it with teammates -> click **Push to Repo** to commit it straight to a Git branch with your `Ed25519` signature.
- **Full Local Git Server:** Standard `git clone`, `git pull`, and `git push` over **HTTPS** and a **built-in SSH server** - works out of the box with VS Code, JetBrains, Neovim, and terminal Git.
- **Instant Engine Switching (`SQLite` <-> `PostgreSQL` & `LocalFS` <-> `S3`):** Start in 10 seconds with embedded `SQLite`, and migrate seamlessly to `PostgreSQL` + `S3/MinIO` when your organization grows to 200-500+ engineers.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Devs["Developer Devices (Client-Side E2EE)"]
        UI["Web / Desktop App (MLS + XChaCha20)"]
        CLI["Git CLI / IDE (SSH & Smart HTTP)"]
    end

    subgraph Bunker["DevBunker Node (Single Go Binary)"]
        Relay["Zero-Knowledge WebSocket Relay"]
        Bridge["Code-Native Chat-Git Bridge"]
        Forge["Embedded Git Server (HTTP + SSH)"]
        Store["Pluggable Storage & DB Drivers"]
    end

    subgraph Backends["Elastic Persistence"]
        DB[("SQLite WAL or PostgreSQL")]
        Media[("Local Disk or S3 / MinIO")]
    end

    UI <-->|"Ciphertext Envelopes"| Relay
    UI -->|"Signed Chat Commit"| Bridge
    CLI <-->|"git push / pull"| Forge
    Bridge <--> Forge
    Bridge <--> Relay
    Relay --> Store
    Forge --> Store
    Store --> DB
    Store --> Media
```

<details>
<summary><b>Click to inspect how "Push from Chat to Git" works under the hood</b></summary>
<br />

1. A developer shares a code block or unified diff inside an encrypted channel (e.g., `#core-engine-dev`).
2. Teammates discuss it via encrypted text, screenshots, or voice notes.
3. An authorized developer clicks **Push to Repo**, choosing the target repository and branch (`main` or a new feature branch).
4. **Locally on the client**, the decrypted code is packaged, signed with the developer's `Ed25519` key, and committed to the embedded Git engine.
5. DevBunker broadcasts an encrypted `[GIT SYNC]` interactive commit card back to the channel with instant diff preview and thread replies.

Read the full breakdown in **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)**.
</details>

<details>
<summary><b>Click to compare Small Team vs. 500-Developer Enterprise Profiles</b></summary>
<br />

| Profile | Users | Database Driver | Media Backend | Expected RAM | Deployment |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Indie / Startup** | 2 - 25 | `sqlite` (WAL) | `local` | ~45 - 80 MB | Single binary `./devbunker serve` |
| **Mid-Size Studio** | 25 - 150 | `postgres` | `local` / `s3` | ~150 - 300 MB | Docker Compose on VPS / Office Server |
| **Enterprise Org** | 150 - 500+ | `postgres` (HA) | `s3` (MinIO/AWS) | ~400 MB - 1 GB | Dedicated Linux Host / Kubernetes |

</details>

---

## Cryptography Built for Decades

DevBunker never invents custom ciphers. Every layer uses peer-reviewed standards with versioned headers ready for post-quantum hybrid upgrades:

- **Group E2EE at Scale (`MLS - IETF RFC 9420`):** Binary ratchet trees scale key rotations logarithmically `O(log N)` - adding or offboarding a developer in a 500-person channel takes milliseconds while guaranteeing **Forward Secrecy** and **Post-Compromise Security**.
- **Authenticated Encryption:** `XChaCha20-Poly1305` & `AES-256-GCM` for messages and `4 MB` streaming media chunks.
- **Identity & Key Exchange:** `Ed25519` signatures + `X25519` key agreement (with `v2` envelope headers reserved for `X25519 + ML-KEM-768` post-quantum hybrid KEM).
- **Local Key Vault Protection:** `Argon2id` memory-hard key derivation for encrypted recovery kits.

<details>
<summary><b>Click to inspect how Voice, Photo & Video Encryption works</b></summary>
<br />

- The server **never** sees plaintext photos, voice audio, or videos, and never generates server-side thumbnails.
- Your client extracts Opus voice waveforms and image previews **locally**, slices files into `4 MB` chunks, encrypts each chunk with a unique `FileKey` + `HKDF` nonce, uploads opaque ciphertext to `LocalFS` or `S3`, and sends the `FileKey` inside the MLS-encrypted chat message.

Deep dive: **[`docs/CRYPTOGRAPHY.md`](docs/CRYPTOGRAPHY.md)**.
</details>

---

## Quickstart (Target CLI & Docker)

> [!TIP]
> **Project Status:** **v0.7.0** is live! Adds **Local Bare-Repo Pull Requests (`git merge-tree` 3-way merge + live branch diffs + encrypted `[GIT // PR]` chat cards), E2EE Epoch Key Rotation & Owner Member Offboarding (forward secrecy + instant JWT/WS/SSH revocation), Encrypted Vault Restore (`.json` import on Login & Access tabs), Zero-Knowledge `Ctrl+K` Command Palette (in-memory plaintext search), & Message Replies** across all 4 alphabetical UI languages (`DE`, `EN`, `ES`, `RU`), alongside **Encrypted Voice/Photos/Video (`LocalFS` <-> `S3`)** and **Windows / macOS (`arm64` & `x64`) / Linux** Desktop installers.

### Option 1: Install DevBunker Desktop (Recommended)
1. Download the native installer for your OS from **[GitHub Releases](https://github.com/Raul894123/DevBunker/releases)**:
   - **Windows (`x64`):** `DevBunker-Setup-windows-x64.exe`
   - **macOS (Apple Silicon M1/M2/M3/M4):** `DevBunker-Desktop-macos-arm64.dmg`
   - **macOS (Intel):** `DevBunker-Desktop-macos-x64.dmg` *(first launch after dragging to `/Applications`: run `xattr -cr /Applications/DevBunker.app` once for unsigned open-source builds)*
   - **Linux (`x86_64`):** `DevBunker-Desktop-linux-x86_64.AppImage`
2. Launch it - DevBunker starts its own embedded encrypted server silently in the background (no manual terminal needed!), stays alive in the Windows tray or macOS Menu Bar/Dock on close, and switches anytime between **`[NODE: LOCAL]`** and **`[NODE: REMOTE]`**. *(Building on your own Mac? Run `./build-macos.sh`.)*

### Option 2: Run as a Headless Single Binary (Server / VPS)
```bash
# Initialize config (devbunker.toml) and SSH keys
./devbunker init

# Launch Web UI + E2EE Messenger Relay + Local Git Server
./devbunker serve
```

<details>
<summary><b>Click to inspect a sample <code>devbunker.toml</code> configuration</b></summary>
<br />

```toml
[server]
host = "0.0.0.0"
http_port = 8443
air_gapped = true   # Zero external network calls

[git]
enabled = true
ssh_port = 2222
repos_dir = "./data/repos"

[database]
# Switch anytime between "sqlite" and "postgres"
driver = "sqlite"
sqlite_path = "./data/devbunker.db"

[media]
# Switch anytime between "local" and "s3"
driver = "local"
local_dir = "./data/blobs"
```

Need to scale from `SQLite` to `PostgreSQL` later? Run one command:
```bash
./devbunker db switch --from sqlite://./data/devbunker.db --to postgres://user:pass@db:5432/devbunker
```
</details>

---

## Documentation Hub

| Document | What's Inside |
| :--- | :--- |
| **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** | System topology, WebSocket relay, Git engine, DB & S3 abstraction layers |
| **[`docs/CRYPTOGRAPHY.md`](docs/CRYPTOGRAPHY.md)** | Threat model, MLS (RFC 9420) ratchet trees, chunked media E2EE, PQ readiness |
| **[`docs/SPECIFICATION.md`](docs/SPECIFICATION.md)** | Directory layout, ER database diagram, REST/WS/Git APIs, full roadmap |
| **[`docs/QUICKSTART_GUIDE.md`](docs/QUICKSTART_GUIDE.md)** | Complete installation & operations manual (Binary, Docker, Git HTTP/SSH, LAN TLS, Postgres) |
| **[`docs/MANUAL.ru.md`](docs/MANUAL.ru.md)** | Complete step-by-step Russian installation & user manual |
| **[`SECURITY.md`](SECURITY.md)** | Sovereign autonomy pledge, zero-telemetry guarantee & vulnerability reporting |

---

## Project Roadmap

- [x] **Phase 0 - Architecture & Cryptographic Specification** *(Complete)*
- [x] **Phase 1 - Core E2EE Messenger, Code Snippets & `SQLite`/`Postgres` Layer** *(Complete - v0.1)*
- [x] **Phase 2 - Embedded Git Server (HTTP/SSH) & One-Click "Push from Chat"** *(Complete - v0.2)*
- [x] **Desktop App (`v0.3`) - Frameless Tactical Client, Embedded Server, Background Tray & Installer (`Setup.exe`)** *(Complete - v0.3)*
- [x] **Phase 3 - Encrypted Voice Notes, Photos & Streaming Video (`LocalFS` + `S3` SigV4 Chunk Store)** *(Complete - v0.4)*
- [ ] **Phase 4 - 500-Dev Org Suite: Full MLS TreeKEM, PR Threads, RBAC & OIDC** *(Next Up - v1.0)*

---

## License & Trust

Dual-licensed under your choice of either:
- **[MIT License](LICENSE-MIT)**
- **[Apache License, Version 2.0](LICENSE-APACHE)**

You are free to self-host, inspect, fork, and deploy **DevBunker** for personal, indie, or commercial organizations of any size - forever free and completely under your own control.

<div align="center">
  <sub>Built for teams who value privacy, clean code, and true ownership. If this vision resonates with you, drop a ⭐ on GitHub!</sub>
</div>
