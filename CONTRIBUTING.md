# Contributing to DevBunker

Thank you for helping build **DevBunker** - a sovereign, local-first Git forge and encrypted messenger for engineering teams!

---

## Non-Negotiable Project Rules

Every pull request must uphold these four invariants:

1. **Zero Telemetry, Forever:** Never introduce external analytics, third-party CDN script/font loads, or automatic outbound network requests. Every feature must work in air-gapped LAN mode.
2. **No Homegrown Cryptography:** All cryptographic changes must adhere to [`docs/CRYPTOGRAPHY.md`](docs/CRYPTOGRAPHY.md), use vetted libraries, and undergo dedicated security review.
3. **Database & Storage Parity:** Any new schema migration or query in `internal/storage` must pass integration tests on **both** `SQLite` and `PostgreSQL`. Any blob change in `internal/blob` must work on **both** `LocalFS` and `S3`.
4. **Single-Binary Ergonomics:** Keep the default installation free of mandatory external daemons so a 3-person team can always run `./devbunker serve` in seconds.

---

## Workflow

1. Check [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`docs/SPECIFICATION.md`](docs/SPECIFICATION.md) before starting major features.
2. Open an Issue (or comment on an existing one) to align on design before writing large patches.
3. Use clear, conventional commit prefixes:
   - `feat(chat): ...`
   - `feat(git): ...`
   - `feat(crypto): ...`
   - `fix(storage): ...`
   - `docs: ...`
4. Ensure tests pass for both database drivers before opening a Pull Request.

---

## Dual Licensing

Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in DevBunker by you shall be dual-licensed under both the **MIT License** ([`LICENSE-MIT`](LICENSE-MIT)) and the **Apache License, Version 2.0** ([`LICENSE-APACHE`](LICENSE-APACHE)), without any additional terms or conditions.
