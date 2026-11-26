# Architecture, Storage Drivers & Scaling (`SQLite` -> `PostgreSQL` & `S3`)

DevBunker compiles into **one static binary** (`CGO_ENABLED=0`) with the production `React 19 + TypeScript` bundle embedded via `go:embed`. There is no separate frontend server, no external Redis dependency, and no background SaaS controller.

---

## 1. High-Level Topology

```text
Developer Client (Browser / Desktop Electron)
   |-- WebSocket + REST (AES-256-GCM Ciphertext Envelopes) ---> DevBunker Go Binary
   '-- Git CLI / IDE (Smart HTTP :8080 or Go SSH :2222)  --->   |- E2EE Relay Hub
                                                               |- Git Forge Engine (Bare Repos)
                                                               |- SQL Driver (SQLite WAL | PostgreSQL)
                                                               '- Blob Driver (LocalFS | S3 / MinIO SigV4)
```

- **Local Mode (`[2 - 25 devs]`):** Zero setup. Uses pure-Go `SQLite` (WAL journal mode) + `LocalFS` chunk storage (`./data/blobs`).
- **Studio / Org Mode (`[25 - 500+ devs]`):** Point `devbunker.toml` at `PostgreSQL` (`pgx` connection pool) and `S3` / `MinIO` / `Ceph` using pure-Go AWS Signature V4 (`internal/blob/store.go`).

---

## 2. Live Zero-Downtime Database Switcher (`SQLite` <-> `PostgreSQL`)

You never hit a dead end as your team grows. When it is time to upgrade from single-node `SQLite` to `PostgreSQL`:

```bash
./devbunker db switch \
  --from "sqlite://./data/devbunker.db" \
  --to "postgres://devbunker:strongpass@127.0.0.1:5432/devbunker?sslmode=disable"
```
What `devbunker db switch` does automatically:
1. Exports users, devices, invites, channels, encrypted epoch key envelopes, repositories, SSH keys, encrypted messages, and encrypted blob manifests via `ExportSnapshot`.
2. Imports every record inside a transactional PostgreSQL batch (`ImportSnapshot`).
3. Computes deterministic `SHA-256` table integrity digests on source and destination to verify 100% parity before completing.
4. Update `[database]` in `devbunker.toml` to `driver = "postgres"` and restart `./devbunker serve`.

---

## 3. Pluggable Blob Storage (`LocalFS` <-> `S3 / MinIO`)

All encrypted voice notes, screenshots, photos, videos, and files are sliced client-side into `4 MB` ciphertext chunks and stored via the `blob.Store` interface (`internal/blob/store.go`):

```toml
[media]
driver = "s3"              # "local" or "s3"
local_dir = "./data/blobs"
s3_endpoint = "http://127.0.0.1:9000"
s3_bucket = "devbunker-media"
s3_region = "us-east-1"
s3_access_key = "minioadmin"
s3_secret_key = "minioadmin"
s3_use_path_style = true
```
Because DevBunker implements AWS SigV4 signing natively in Go (`internal/blob/store.go`), switching to MinIO, AWS S3, Cloudflare R2, or Hetzner Object Storage pulls zero bloated SDK dependencies.

---

## 4. LAN / Public VPS HTTPS Deployment (Reverse Proxy)

Browsers (Chrome, Edge, Safari, Firefox) restrict WebCrypto (`window.crypto.subtle`) and `MediaRecorder` APIs to secure origins (`http://localhost`, `http://127.0.0.1`, or `https://*`).

For shared LAN servers (`http://192.168.1.50`) or VPS domains (`bunker.company.com`), place **Caddy** in front of DevBunker:

```caddyfile
bunker.company.internal {
    tls internal
    reverse_proxy 127.0.0.1:8080
}
```
Note: In **DevBunker Desktop**, connecting to a plain HTTP LAN IP via `[NODE: REMOTE]` automatically appends Chromium's `--unsafely-treat-insecure-origin-as-secure` flag on restart if HTTPS is unavailable on a private air-gapped network.
