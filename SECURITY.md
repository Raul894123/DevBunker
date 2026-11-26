# Security Policy & Sovereign Autonomy Pledge

## 1. Sovereign Autonomy & Zero-Telemetry Guarantee

**DevBunker** is built around an uncompromising guarantee: **the creator and maintainers of DevBunker have zero access to, visibility into, or control over your deployment.**

- **Zero Outbound Telemetry:** DevBunker contains no analytics SDKs, crash beacons, usage pings, or hidden phone-home calls.
- **Zero Kill-Switches or License Checks:** Once downloaded or compiled, a DevBunker node runs indefinitely on your hardware without contacting any external server.
- **Air-Gap Compatible:** DevBunker operates at 100% capability inside isolated local networks with no internet gateway.
- **Auditable & Reproducible:** Every line of server and client cryptographic code is open source under `MIT OR Apache-2.0`. Official releases will publish deterministic `SHA-256` checksums and build provenance.

---

## 2. Cryptographic Principles

For full details on key exchange, cipher suites, and media encryption, read [`docs/CRYPTOGRAPHY.md`](docs/CRYPTOGRAPHY.md).

- **Standardized Primitives Only:** `MLS (RFC 9420)`, `X25519`, `Ed25519`, `XChaCha20-Poly1305`, `AES-256-GCM`, `HKDF-SHA256`, and `Argon2id`.
- **Client-Side E2EE:** Messages, code snippets in chat, voice notes, photos, and videos are encrypted on the user's device before transmission.

---

## 3. Reporting a Vulnerability

**Please do NOT open a public GitHub Issue for security or cryptographic vulnerabilities.**

Instead, please report security issues privately using **GitHub Private Vulnerability Reporting**:
1. Go to the [**Security Advisories**](https://github.com/Raul894123/DevBunker/security/advisories/new) tab of this repository.
2. Submit a private report detailing:
   - Affected component (`chat`, `mls`, `git`, `storage`, `blob`, or `web` client)
   - Reproduction steps or proof-of-concept
   - Potential impact on confidentiality, integrity, or availability

We aim to acknowledge reports within **72 hours** and coordinate a patched release + public advisory credit once a fix is verified.
