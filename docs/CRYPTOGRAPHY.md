# DevBunker Cryptography & Security Architecture

> **Core Rule:** Never roll custom cryptographic primitives. DevBunker builds strictly on standardized, peer-reviewed IETF protocols and battle-tested cryptographic libraries, designed with versioned envelopes for multi-decade longevity and post-quantum readiness.

---

## 1. Threat Model & Trust Boundaries

### What DevBunker Guarantees
1. **Zero Creator Access:** The creator and maintainers of DevBunker operate zero central infrastructure. Every organization runs its own isolated server and holds its own keys.
2. **Confidentiality & Authenticity of Chat & Media (E2EE):** Even if an attacker dumps the server database, intercepts S3 buckets, or compromises the VPS hosting provider, all chat messages, code snippets shared in chat, photos, voice notes, and video attachments remain undecipherable ciphertext.
3. **Forward Secrecy (FS) & Post-Compromise Security (PCS):** Compromising a device's current session state does not expose past messages from previous epochs, and routine MLS ratchet updates heal group security once a compromised device is removed.
4. **Instant Employee Offboarding:** In a 500-person company, revoking a developer's account triggers an immediate MLS `Remove` commit, rotating group epoch keys so the departed device is cryptographically locked out of all future messages.

### Honest Architectural Boundaries
- **Git Repository Contents:** Because a Git server must compute `git pack-objects`, branch diffs, merge checks, and web tree browsing, bare Git repositories on the server are protected via **TLS 1.3 / SSH in transit** and **disk/volume encryption at rest** on your self-hosted hardware (with optional `git-crypt` / signed commits `Ed25519` on the client).
- **Routing Metadata:** To route real-time WebSocket envelopes and enforce access control, the server knows *which* user ID belongs to *which* channel ID and the timestamp/size of encrypted envelopes, while message bodies, filenames, media thumbnails, and voice waveforms remain encrypted inside the E2EE payload.

---

## 2. Cryptographic Cipher Suites

Every encrypted envelope and key package begins with an explicit 2-byte `ProtocolVersion` + `CipherSuiteID` header to enable seamless cryptographic upgrades without breaking older history.

| Component | Standard Suite (`v1` - Default) | Post-Quantum Hybrid Suite (`v2` - Planned) | Purpose |
| :--- | :--- | :--- | :--- |
| **Group Key Agreement** | **MLS (RFC 9420)** TreeKEM | **MLS** Hybrid TreeKEM | `O(log N)` group encryption up to 500+ members |
| **Key Encapsulation (KEM)** | `X25519` (RFC 7748) | `X25519 + ML-KEM-768` (FIPS 203) | Ephemeral & ratcheted key exchange |
| **Digital Signatures** | `Ed25519` (RFC 8032) | `Ed25519 + ML-DSA-65` | Device identity, MLS commits, Git commit signing |
| **Symmetric AEAD** | `XChaCha20-Poly1305` / `AES-256-GCM` | `XChaCha20-Poly1305` (256-bit) | Message payloads & 4 MB media chunks |
| **Key Derivation (KDF)** | `HKDF-SHA256` (RFC 5869) | `HKDF-SHA384` | Epoch secrets, sender keys, chunk nonces |
| **Password / Vault KDF** | `Argon2id` (`m=64 MiB, t=3, p=4`) | `Argon2id` (`m=128 MiB, t=3, p=4`) | Protects local encrypted key backup passphrase |

---

## 3. Why MLS (RFC 9420) Instead of Pairwise Ratchets?

Traditional pairwise protocols (like classic Signal Double Ratchet) encrypt messages individually for each device (`O(N)` work), which becomes slow and fragile in company-wide channels of 200-500 developers with multiple devices each (laptop + phone = 1,000 endpoints).

**Messaging Layer Security (MLS - IETF RFC 9420)** arranges member devices as leaves of an asynchronous binary ratchet tree:

```mermaid
flowchart TD
    Root["Group Epoch Secret #42 - Shared in O(log N)"]
    L1["Subtree Node A"]
    R1["Subtree Node B"]
    L2["Subtree A1"]
    L3["Subtree A2"]
    R2["Subtree B1"]
    R3["Subtree B2"]
    D1["@alex Laptop (Ed25519 + X25519)"]
    D2["@alex Phone"]
    D3["@katya Workstation"]
    D4["@max Laptop"]
    D5["... up to 500+ devs"]

    Root --> L1
    Root --> R1
    L1 --> L2
    L1 --> L3
    R1 --> R2
    R1 --> R3
    L2 --> D1
    L2 --> D2
    L3 --> D3
    R2 --> D4
    R3 --> D5
```

- **Adding or removing a developer** in a 500-person channel requires updating only `log2(1000) ~ 10` tree nodes instead of 1,000 pairwise sessions.
- Every message is encrypted **once** under the current epoch's sender ratchet secret and authenticated with the sender device's signature.

---

## 4. End-to-End Encrypted Media Pipeline (Photos, Voice, Video)

Servers never inspect, transcode, or thumbnail plaintext media:

1. **Client-Side Pre-Processing:**
   - **Photos:** Browser/client strips EXIF GPS metadata by default and generates a tiny blurred/low-res preview (`< 8 KB`).
   - **Voice Messages:** Client records Opus audio (`24-32 kbps`) and computes a 48-bar amplitude waveform array locally.
   - **Videos:** Client extracts duration, resolution, and a single poster frame locally.
2. **Client-Side Chunked AEAD Encryption:**
   - Client generates a fresh random 256-bit `FileKey` and `BaseNonce` via CSPRNG.
   - Media is sliced into `4 MB` chunks. Chunk `i` is encrypted with `XChaCha20-Poly1305` using `Nonce_i = HKDF(BaseNonce, i)` and associated data `AAD = FileID || ChunkIndex || IsFinalChunk` (preventing chunk reordering or truncation attacks).
3. **Zero-Knowledge Upload & Descriptor Delivery:**
   - Encrypted chunks are uploaded to `BlobStore` (`LocalFS` or `S3`). The server sees only opaque encrypted bytes.
   - The `FileKey`, `SHA-256` ciphertext digest, MIME type, filename, preview thumbnail, and voice waveform are placed **inside the MLS-encrypted chat message** sent to the channel.
4. **Progressive Decryption:**
   - Recipients decrypt the chat message, verify chunk integrity, and progressively decrypt video/voice chunks in memory via WebCrypto / Streams API.

---

## 5. Secure Chat-to-Git Commit Bridge

Because chat is E2EE while a shared Git branch is readable by authorized repository collaborators via Git CLI:
- DevBunker **never** automatically leaks chat messages into Git without explicit user action.
- When a developer clicks **"Push to Repo"** on a code block or patch in chat, the action executes **on that developer's client**:
  1. The client takes the already-decrypted code block in local memory.
  2. Shows a clear confirmation dialog (`Repository`, `Target Branch`, `File Path`, `Commit Message`).
  3. Signs the commit metadata using the developer's `Ed25519` key and transmits it to the Git engine, then posts a signed `[GIT SYNC]` reference card back into the encrypted room.
