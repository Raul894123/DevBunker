## Summary

Briefly describe what this PR implements or fixes.

## Architectural Checklist

- [ ] **Zero Telemetry:** No external network requests, third-party CDNs, or tracking added.
- [ ] **Storage Parity:** Tested against both `SQLite` and `PostgreSQL` (if touching `internal/storage`) and `LocalFS` / `S3` (if touching `internal/blob`).
- [ ] **Crypto Safety:** Adheres strictly to [`docs/CRYPTOGRAPHY.md`](docs/CRYPTOGRAPHY.md) (if touching `crypto` or `mls`).
- [ ] **Documentation:** Updated relevant docs in `docs/` or `README.md` if behavior or config changed.
