# Git Forge: Smart HTTP, Built-In SSH & Push from Chat

**DevBunker** integrates an embedded Git Forge right beside the E2EE workspace (`[02 // GIT FORGE]`). Repositories are stored as standard bare Git directories under `./data/repos/<slug>.git`.

---

## 1. Creating & Inspecting Repositories

Open **`[02 // GIT FORGE]`**:
- Click **`+ NEW REPO`** to create a new bare repository (initialized with a README and initial commit on `main` or custom default branch).
- Switch branches/refs in the header selector, browse directory trees (`TREE`), view file source code (`BLOB`), inspect recent commit history (`COMMITS`), and read colorized commit diffs.

---

## 2. Smart HTTP (`git clone / pull / push`)

DevBunker exposes Git Smart HTTP at `/git/<slug>.git`, protected by HTTP Basic Auth against your `Argon2id` user credentials:

```bash
# Clone the starter core-repo
git clone http://localhost:8080/git/core-repo.git

# Or against your remote LAN/HTTPS bunker domain
git clone https://bunker.company.com/git/core-repo.git
```
When Git prompts for username and password, enter your **DevBunker username** and **password** (works identically with VS Code, JetBrains IDEs, SourceTree, and terminal `git`).

---

## 3. Built-In Go SSH Server (Port `:2222`)

DevBunker runs an embedded pure-Go SSH server on port `2222` (no system OpenSSH daemon needed!) using an auto-generated `Ed25519` host key stored under `./data/ssh_host_ed25519_key`.

### Register Your Public SSH Key
1. Copy your local public key (create one if needed: `ssh-keygen -t ed25519`).
2. Open **`[03 // ACCESS & SSH]`** in DevBunker.
3. Paste your `ssh-ed25519 ...` or `ssh-rsa ...` public key, give it a label, and save.
4. Clone & push over SSH:
   ```bash
   git clone ssh://git@localhost:2222/core-repo.git
   ```
5. Optionally add an alias in `~/.ssh/config`:
   ```sshconfig
   Host devbunker
     HostName 127.0.0.1
     Port 2222
     User git
     IdentityFile ~/.ssh/id_ed25519
   ```
   Then clone simply with `git clone devbunker:core-repo.git`.

---

## 4. Signature Feature: One-Click `PUSH TO REPO ->` from E2EE Chat & Local Pull Requests (`v0.7.0`)

Stop copy-pasting code snippets and `.patch` files out of Slack/Telegram!

1. Inside **`[01 // MESSENGER]`**, click **`[+ CODE]`**, select language/filename (`main.go`, `fix.diff`, etc.) or paste a code snippet, and send it encrypted to your teammates.
2. Once the team approves in chat, click **`PUSH TO REPO ->`** right on that decrypted message card.
3. Pick:
   - **Target Repository** (`core-repo`, etc.)
   - **Target Branch** (`main` or type a new feature branch)
   - **Mode:**
     - `FILE`: Writes the exact code snapshot to the target file path using an isolated temporary `GIT_INDEX_FILE` + `git commit-tree` atomic bare update (safe against concurrent pushes without touching checked-out files).
     - `PATCH`: Applies a unified `.diff` cleanly against the bare repository index.
   - **Commit Message**
4. Click **`COMMIT & SYNC ->`**.
5. DevBunker executes the Git commit immediately and broadcasts a live **`[GIT // SYNC]`** card back into the channel with the commit SHA and an interactive **`INSPECT DIFF ->`** viewer.

### Local Pull Requests & Bare-Repo 3-Way Merge
Open **`[02 // GIT FORGE]` -> `PULL REQUESTS`**:
- Open a PR between any source feature branch and target branch (e.g. `feat/auth -> main`).
- Inspect ahead commits, diffstat, and unified colorized diffs calculated directly inside the bare Git repository.
- Click **`MERGE PR ->`** to execute an isolated pure bare-repo 3-way merge via `git merge-tree --write-tree` + two-parent `git commit-tree` (automatically rejecting conflicts with `409 Conflict` without leaving dirty working trees) and broadcast an encrypted **`[GIT // PR]`** status card to the linked channel.
