# E2EE Cryptography & Media Encryption

**DevBunker** treats the server as an untrusted blind relay for team chat history and uploaded media. Plaintext chat text, code drops, screenshots, voice audio, and video streams never touch the server database unencrypted.

---

## 1. Key Generation & Device Identity (`web/src/crypto/e2ee.ts`)

Every developer device generates two non-exportable or vault-managed WebCrypto keypairs locally in browser/Desktop storage (`localStorage` + `IndexedDB`):
1. **Identity Signing Keypair:** `ECDSA P-256` (`SHA-256`) - signs encrypted payloads to prevent spoofing and verify message authorship (`verifiedSig` badge in UI).
2. **Key Exchange Keypair:** `ECDH P-256` - derives shared pairwise wrapping secrets to deliver channel symmetric keys to teammates and newly invited members.
3. **SHA-256 Public Fingerprint:** Displayed on login and under **`VERIFIED CHANNEL DEVICES`** in the right inspector so teammates can compare device fingerprints out-of-band.

---

## 2. Channel Messages & Ciphertext Verification (`RAW`)

- Each channel maintains versioned symmetric `epoch` keys (`AES-256-GCM`, 256-bit).
- Before any message, code snippet, or commit note leaves your device:
  1. Payload JSON is encrypted locally with a fresh random `96-bit` IV under `AES-256-GCM`.
  2. The resulting ciphertext is signed with the device's `ECDSA P-256` private key.
  3. Only opaque base64 ciphertext, IV, epoch number, signature, and wrapped device key envelopes travel over REST/WebSocket to `SQLite`/`PostgreSQL`.
- Click **`RAW`** on any message row inside `[01 // MESSENGER]` to inspect the exact base64 ciphertext, IV, epoch, and cryptographic signature directly in the UI.

---

## 3. End-to-End Encrypted Voice Notes, Photos & Video (`v0.4+`)

All binary media follows strict client-side E2EE before hitting `LocalFS` or `S3/MinIO`:

1. **Local EXIF/GPS Stripping:** Dropped, pasted (`Ctrl+V`), or uploaded images are re-encoded onto an offscreen `<canvas>` before encryption, stripping camera serials, thumbnails, and GPS EXIF tags on your machine.
2. **4 MB Chunked Encryption:** Every file/recording is split into `4 MB` slices. A random 256-bit `FileKey` encrypts every chunk individually with a chunk-specific IV via `AES-256-GCM`.
3. **Opaque Upload:** Encrypted chunks upload to `/api/v1/blobs/upload`; the server returns an opaque blob manifest ID (`encrypted_blobs` table).
4. **Zero-Knowledge Key Distribution:** The `FileKey`, chunk metadata, MIME type, image preview thumbnail (encrypted), or 40-bar voice waveform array travel exclusively inside the encrypted chat message envelope.
5. **Client Playback & Decryption:** Receiving clients fetch opaque encrypted chunks, decrypt them in browser memory, assemble a local `blob:` URL, verify integrity, and render voice notes (`1X / 1.5X / 2X`), lightbox photos, or streaming video.

---

## 4. Recovery Kit (PBKDF2-SHA256 Export & Restore) & Epoch Key Rotation (`v0.7.0`)

- **Key Vault Export & Restore:** In **`[03 // ACCESS & SSH]`** (or directly from **`RESTORE E2EE KEY VAULT`** on the login screen), enter a recovery passphrase (minimum 8 characters) to export or import your local device private keys and cached channel epoch keys encrypted with **`PBKDF2-SHA256` (210,000 rounds) + `AES-256-GCM`** as a portable `.json` backup kit.
- **Epoch Key Rotation (`ROTATE KEY`):** Click **`ROTATE KEY`** in any channel header to advance `current_epoch`, wrap a fresh 256-bit `AES-256-GCM` key strictly for currently active channel devices, and keep prior epoch keys locally cached so historical messages remain readable while future messages gain Forward Secrecy.
- **Owner Member Offboarding (`REVOKE`):** When the bunker owner clicks **`REVOKE`** on a departed member in the Roster, the server immediately revokes all active JWT sessions, WebSocket connections, SSH keys, and channel memberships, and the client rotates channel epoch keys so the removed user cannot read new ciphertexts.
- **Zero-Knowledge `Ctrl+K` Search:** Full-text message search runs strictly in browser memory over already-decrypted channel messages (`0` plaintext search queries sent to the server).
- Password hashing for node authentication uses **`Argon2id`** (`internal/auth/auth.go`) paired with `HMAC-SHA256` session tokens.
