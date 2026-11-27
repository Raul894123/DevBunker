package server_test

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"golang.org/x/crypto/ssh"

	"github.com/Raul894123/DevBunker/internal/auth"
	"github.com/Raul894123/DevBunker/internal/blob"
	"github.com/Raul894123/DevBunker/internal/config"
	"github.com/Raul894123/DevBunker/internal/git"
	"github.com/Raul894123/DevBunker/internal/server"
	"github.com/Raul894123/DevBunker/internal/storage"
)

func TestFullOnboardingE2EEAndGitForgeFlow(t *testing.T) {
	tmp := t.TempDir()
	cfg := config.Default()
	cfg.Server.DataDir = tmp
	cfg.Git.ReposDir = filepath.Join(tmp, "repos")
	cfg.Media.LocalDir = filepath.Join(tmp, "blobs")
	cfg.Database.SQLitePath = filepath.Join(tmp, "bunker.db")
	cfg.Security.TokenSecretPath = filepath.Join(tmp, "auth.secret")

	store, err := storage.Open("sqlite", cfg.Database.SQLitePath, "", 1)
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer store.Close()

	if err := store.Migrate(context.Background()); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	forge := git.NewForge(cfg.Git.ReposDir)
	blobStore, err := blob.Open(cfg.Media)
	if err != nil {
		t.Fatalf("open blob store: %v", err)
	}
	tokens, err := auth.LoadOrCreateTokenManager(cfg.Security.TokenSecretPath, time.Hour)
	if err != nil {
		t.Fatalf("token manager: %v", err)
	}

	mockUI := fstest.MapFS{
		"index.html": {Data: []byte("<html><body>DevBunker UI</body></html>")},
	}

	srv := server.New(cfg, store, forge, blobStore, tokens, mockUI)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	password := "super-secret-pass-123"
	regBody, _ := json.Marshal(map[string]any{
		"username":         "alex",
		"display_name":     "Alex",
		"password":         password,
		"device_id":        "dev_owner_1",
		"identity_pub_key": "PUB_ID_OWNER",
		"exchange_pub_key": "PUB_EX_OWNER",
		"fingerprint":      "112233445566",
	})
	resp, err := http.Post(ts.URL+"/api/v1/auth/register", "application/json", bytes.NewReader(regBody))
	if err != nil || resp.StatusCode != http.StatusCreated {
		t.Fatalf("register owner failed: err=%v status=%v", err, resp)
	}
	var ownerAuth struct {
		Token string       `json:"token"`
		User  storage.User `json:"user"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&ownerAuth)
	resp.Body.Close()

	// 1. Create a new bare Git repository via REST
	repoReqBody, _ := json.Marshal(map[string]any{
		"slug":           "engine-x",
		"description":    "Tactical crypto core",
		"default_branch": "main",
	})
	repoReq, _ := http.NewRequest("POST", ts.URL+"/api/v1/repos", bytes.NewReader(repoReqBody))
	repoReq.Header.Set("Authorization", "Bearer "+ownerAuth.Token)
	repoResp, err := http.DefaultClient.Do(repoReq)
	if err != nil || repoResp.StatusCode != http.StatusCreated {
		t.Fatalf("create repo failed: err=%v status=%d", err, repoResp.StatusCode)
	}
	repoResp.Body.Close()

	// 2. Push code directly from Chat ("Push to Repo" flow)
	chatCommitBody, _ := json.Marshal(map[string]any{
		"branch":    "main",
		"file_path": "pkg/core/engine.go",
		"content":   "package core\n\nfunc Ready() bool { return true }\n",
		"mode":      "file",
		"message":   "feat: initial commit straight from E2EE chat",
	})
	ccReq, _ := http.NewRequest("POST", ts.URL+"/api/v1/repos/engine-x/chat-commit", bytes.NewReader(chatCommitBody))
	ccReq.Header.Set("Authorization", "Bearer "+ownerAuth.Token)
	ccResp, err := http.DefaultClient.Do(ccReq)
	if err != nil || ccResp.StatusCode != http.StatusCreated {
		t.Fatalf("chat-commit failed: err=%v status=%d", err, ccResp.StatusCode)
	}
	var ccResult struct {
		Commit git.CommitInfo `json:"commit"`
	}
	_ = json.NewDecoder(ccResp.Body).Decode(&ccResult)
	ccResp.Body.Close()
	if ccResult.Commit.SHA == "" {
		t.Fatalf("expected non-empty commit SHA")
	}

	// 3. Verify real `git clone` and `git push` over Smart HTTP!
	if _, lookErr := exec.LookPath("git"); lookErr == nil {
		parsedURL, _ := url.Parse(ts.URL)
		authedCloneURL := fmt.Sprintf("http://alex:%s@%s/git/engine-x.git", url.PathEscape(password), parsedURL.Host)
		workClone := filepath.Join(tmp, "work-clone")

		cloneCmd := exec.Command("git", "clone", authedCloneURL, workClone)
		if out, err := cloneCmd.CombinedOutput(); err != nil {
			t.Fatalf("git clone over Smart HTTP failed: %v\n%s", err, string(out))
		}

		clonedBytes, err := os.ReadFile(filepath.Join(workClone, "pkg", "core", "engine.go"))
		if err != nil || !strings.Contains(string(clonedBytes), "Ready()") {
			t.Fatalf("cloned file mismatch: err=%v content=%q", err, string(clonedBytes))
		}

		// Commit a second file via standard git CLI and git push back to DevBunker!
		_ = os.WriteFile(filepath.Join(workClone, "README.md"), []byte("# Engine X\n"), 0o644)
		for _, args := range [][]string{
			{"config", "user.name", "Alex"},
			{"config", "user.email", "alex@devbunker.local"},
			{"add", "README.md"},
			{"commit", "-m", "docs: add readme from terminal"},
			{"push", "origin", "main"},
		} {
			c := exec.Command("git", args...)
			c.Dir = workClone
			if out, err := c.CombinedOutput(); err != nil {
				t.Fatalf("git %v failed: %v\n%s", args, err, string(out))
			}
		}

		// Verify web tree & commits endpoint now see both commits!
		commitsReq, _ := http.NewRequest("GET", ts.URL+"/api/v1/repos/engine-x/commits?ref=main", nil)
		commitsReq.Header.Set("Authorization", "Bearer "+ownerAuth.Token)
		commitsResp, err := http.DefaultClient.Do(commitsReq)
		if err != nil || commitsResp.StatusCode != http.StatusOK {
			t.Fatalf("list commits failed: %v", err)
		}
		var commitList struct {
			Commits []git.CommitInfo `json:"commits"`
		}
		_ = json.NewDecoder(commitsResp.Body).Decode(&commitList)
		commitsResp.Body.Close()
		if len(commitList.Commits) != 2 {
			t.Fatalf("expected 2 commits after git push, got %d", len(commitList.Commits))
		}
	}

	// 4. Register an Ed25519 SSH public key
	pub, _, _ := ed25519.GenerateKey(rand.Reader)
	sshPub, _ := ssh.NewPublicKey(pub)
	pubLine := strings.TrimSpace(string(ssh.MarshalAuthorizedKey(sshPub))) + " alex@workstation"
	sshBody, _ := json.Marshal(map[string]string{
		"title":      "Main Laptop",
		"public_key": pubLine,
	})
	sshReq, _ := http.NewRequest("POST", ts.URL+"/api/v1/ssh-keys", bytes.NewReader(sshBody))
	sshReq.Header.Set("Authorization", "Bearer "+ownerAuth.Token)
	sshResp, err := http.DefaultClient.Do(sshReq)
	if err != nil || sshResp.StatusCode != http.StatusCreated {
		t.Fatalf("register ssh key failed: err=%v status=%d", err, sshResp.StatusCode)
	}
	sshResp.Body.Close()

	// 5. Verify Encrypted Media Blob Upload & Member Download (Phase 3)
	chReq, _ := http.NewRequest("GET", ts.URL+"/api/v1/channels", nil)
	chReq.Header.Set("Authorization", "Bearer "+ownerAuth.Token)
	chResp, err := http.DefaultClient.Do(chReq)
	if err != nil || chResp.StatusCode != http.StatusOK {
		t.Fatalf("list channels failed: %v", err)
	}
	var chBody struct {
		Channels []storage.Channel `json:"channels"`
	}
	_ = json.NewDecoder(chResp.Body).Decode(&chBody)
	chResp.Body.Close()
	if len(chBody.Channels) == 0 {
		t.Fatalf("expected at least 1 default channel")
	}
	chID := chBody.Channels[0].ID

	initBlobReq, _ := http.NewRequest("POST", ts.URL+"/api/v1/channels/"+chID+"/blobs", bytes.NewBufferString(`{}`))
	initBlobReq.Header.Set("Authorization", "Bearer "+ownerAuth.Token)
	initBlobResp, err := http.DefaultClient.Do(initBlobReq)
	if err != nil || initBlobResp.StatusCode != http.StatusCreated {
		t.Fatalf("init blob failed: err=%v status=%v", err, initBlobResp)
	}
	var initBlob struct {
		BlobID string `json:"blob_id"`
	}
	_ = json.NewDecoder(initBlobResp.Body).Decode(&initBlob)
	initBlobResp.Body.Close()
	if initBlob.BlobID == "" {
		t.Fatalf("expected non-empty blob_id")
	}

	cipherChunk := []byte("E2EE_VOICE_OR_VIDEO_AES_GCM_CHUNK_PAYLOAD")
	putReq, _ := http.NewRequest("PUT", ts.URL+"/api/v1/blobs/"+initBlob.BlobID+"/chunks/0", bytes.NewReader(cipherChunk))
	putReq.Header.Set("Authorization", "Bearer "+ownerAuth.Token)
	putResp, err := http.DefaultClient.Do(putReq)
	if err != nil || putResp.StatusCode != http.StatusOK {
		t.Fatalf("put chunk failed: err=%v status=%v", err, putResp)
	}
	putResp.Body.Close()

	compReq, _ := http.NewRequest("POST", ts.URL+"/api/v1/blobs/"+initBlob.BlobID+"/complete",
		bytes.NewBufferString(fmt.Sprintf(`{"chunk_count":1,"total_bytes":%d,"cipher_sha256":"abc123"}`, len(cipherChunk))))
	compReq.Header.Set("Authorization", "Bearer "+ownerAuth.Token)
	compResp, err := http.DefaultClient.Do(compReq)
	if err != nil || compResp.StatusCode != http.StatusOK {
		t.Fatalf("complete blob failed: err=%v status=%v", err, compResp)
	}
	compResp.Body.Close()

	getChunkReq, _ := http.NewRequest("GET", ts.URL+"/api/v1/blobs/"+initBlob.BlobID+"/chunks/0", nil)
	getChunkReq.Header.Set("Authorization", "Bearer "+ownerAuth.Token)
	getChunkResp, err := http.DefaultClient.Do(getChunkReq)
	if err != nil || getChunkResp.StatusCode != http.StatusOK {
		t.Fatalf("get chunk failed: err=%v status=%v", err, getChunkResp)
	}
	gotChunk, _ := io.ReadAll(getChunkResp.Body)
	getChunkResp.Body.Close()
	if !bytes.Equal(gotChunk, cipherChunk) {
		t.Fatalf("chunk byte mismatch: got %q want %q", gotChunk, cipherChunk)
	}
}

func TestV070PullRequestsEpochRotationAndRevocation(t *testing.T) {
	if _, lookErr := exec.LookPath("git"); lookErr != nil {
		t.Skip("git binary required for Pull Request merge tests")
	}

	tmp := t.TempDir()
	cfg := config.Default()
	cfg.Server.DataDir = tmp
	cfg.Git.ReposDir = filepath.Join(tmp, "repos")
	cfg.Media.LocalDir = filepath.Join(tmp, "blobs")
	cfg.Database.SQLitePath = filepath.Join(tmp, "bunker.db")
	cfg.Security.TokenSecretPath = filepath.Join(tmp, "auth.secret")

	store, err := storage.Open("sqlite", cfg.Database.SQLitePath, "", 1)
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer store.Close()
	if err := store.Migrate(context.Background()); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	forge := git.NewForge(cfg.Git.ReposDir)
	blobStore, err := blob.Open(cfg.Media)
	if err != nil {
		t.Fatalf("open blob: %v", err)
	}
	tokens, err := auth.LoadOrCreateTokenManager(cfg.Security.TokenSecretPath, time.Hour)
	if err != nil {
		t.Fatalf("tokens: %v", err)
	}

	srv := server.New(cfg, store, forge, blobStore, tokens, fstest.MapFS{"index.html": {Data: []byte("ok")}})
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	doJSON := func(method, path, tok string, payload any) (int, map[string]any) {
		var bodyReader io.Reader
		if payload != nil {
			b, _ := json.Marshal(payload)
			bodyReader = bytes.NewReader(b)
		}
		req, _ := http.NewRequest(method, ts.URL+path, bodyReader)
		req.Header.Set("Content-Type", "application/json")
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("%s %s error: %v", method, path, err)
		}
		defer resp.Body.Close()
		var out map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return resp.StatusCode, out
	}

	// 1. Register Owner + Invite Member
	code, ownerReg := doJSON("POST", "/api/v1/auth/register", "", map[string]any{
		"username":         "alex",
		"display_name":     "Alex",
		"password":         "owner-pass-1234",
		"device_id":        "dev_alex_1",
		"identity_pub_key": "PUB_ID_ALEX",
		"exchange_pub_key": "PUB_EX_ALEX",
		"fingerprint":      "aaaa1111bbbb2222",
	})
	if code != http.StatusCreated {
		t.Fatalf("owner register status=%d out=%v", code, ownerReg)
	}
	ownerTok := ownerReg["token"].(string)

	code, invOut := doJSON("POST", "/api/v1/invites", ownerTok, map[string]any{"max_uses": 5})
	if code != http.StatusCreated {
		t.Fatalf("create invite status=%d", code)
	}
	inviteCode := invOut["code"].(string)

	code, memberReg := doJSON("POST", "/api/v1/auth/register", "", map[string]any{
		"username":         "elena",
		"display_name":     "Elena",
		"password":         "member-pass-1234",
		"invite_code":      inviteCode,
		"device_id":        "dev_elena_1",
		"identity_pub_key": "PUB_ID_ELENA",
		"exchange_pub_key": "PUB_EX_ELENA",
		"fingerprint":      "cccc3333dddd4444",
	})
	if code != http.StatusCreated {
		t.Fatalf("member register status=%d out=%v", code, memberReg)
	}
	memberTok := memberReg["token"].(string)
	memberUser := memberReg["user"].(map[string]any)
	memberID := memberUser["id"].(string)

	// 2. Create repo, commit main + feature branch, open PR, inspect diff & merge cleanly in bare repo
	code, _ = doJSON("POST", "/api/v1/repos", ownerTok, map[string]any{
		"slug":           "core-pr",
		"description":    "PR engine test repo",
		"default_branch": "main",
	})
	if code != http.StatusCreated {
		t.Fatalf("create repo status=%d", code)
	}

	code, _ = doJSON("POST", "/api/v1/repos/core-pr/chat-commit", ownerTok, map[string]any{
		"branch":    "main",
		"file_path": "README.md",
		"content":   "# Core PR Repo\nline 2\n",
		"mode":      "file",
		"message":   "docs: base main",
	})
	if code != http.StatusCreated {
		t.Fatalf("base main commit failed status=%d", code)
	}

	code, _ = doJSON("POST", "/api/v1/repos/core-pr/chat-commit", memberTok, map[string]any{
		"branch":    "feat/pr-test",
		"file_path": "pkg/feat/hello.go",
		"content":   "package feat\n\nfunc Hello() string { return \"v0.7.0\" }\n",
		"mode":      "file",
		"message":   "feat: add hello package",
	})
	if code != http.StatusCreated {
		t.Fatalf("feature commit failed status=%d", code)
	}

	code, prCreate := doJSON("POST", "/api/v1/repos/core-pr/pulls", memberTok, map[string]any{
		"title":         "Add hello package",
		"description":   "Pure bare-repo PR test",
		"source_branch": "feat/pr-test",
		"target_branch": "main",
	})
	if code != http.StatusCreated {
		t.Fatalf("create PR failed status=%d out=%v", code, prCreate)
	}
	prObj := prCreate["pull"].(map[string]any)
	prID := prObj["id"].(string)
	diffObj := prCreate["diff"].(map[string]any)
	if !strings.Contains(diffObj["patch"].(string), "+package feat") {
		t.Fatalf("expected PR diff to contain +package feat, got: %v", diffObj["patch"])
	}

	code, mergeOut := doJSON("POST", "/api/v1/repos/core-pr/pulls/"+prID+"/merge", ownerTok, map[string]any{})
	if code != http.StatusOK {
		t.Fatalf("merge PR failed status=%d out=%v", code, mergeOut)
	}
	mergedPull := mergeOut["pull"].(map[string]any)
	if mergedPull["status"] != "merged" || mergedPull["merge_sha"] == "" {
		t.Fatalf("unexpected merged PR payload: %v", mergedPull)
	}

	code, blobOut := doJSON("GET", "/api/v1/repos/core-pr/blob?ref=main&path=pkg/feat/hello.go", ownerTok, nil)
	if code != http.StatusOK || !strings.Contains(blobOut["content"].(string), "v0.7.0") {
		t.Fatalf("merged file not found on main: status=%d out=%v", code, blobOut)
	}

	// 3. Test bare-repo 3-way merge conflict returns 409 Conflict
	_, _ = doJSON("POST", "/api/v1/repos/core-pr/chat-commit", memberTok, map[string]any{
		"branch":    "feat/conflict",
		"file_path": "README.md",
		"content":   "# Conflict From Feature\nline 2\n",
		"mode":      "file",
		"message":   "feat: edit readme on branch",
	})
	_, _ = doJSON("POST", "/api/v1/repos/core-pr/chat-commit", ownerTok, map[string]any{
		"branch":    "main",
		"file_path": "README.md",
		"content":   "# Conflict From Main\nline 2\n",
		"mode":      "file",
		"message":   "docs: edit readme on main",
	})
	code, conflictPrOut := doJSON("POST", "/api/v1/repos/core-pr/pulls", memberTok, map[string]any{
		"title":         "Conflicting PR",
		"source_branch": "feat/conflict",
		"target_branch": "main",
	})
	if code != http.StatusCreated {
		t.Fatalf("create conflicting PR status=%d out=%v", code, conflictPrOut)
	}
	conflictPrID := conflictPrOut["pull"].(map[string]any)["id"].(string)
	code, conflictMergeOut := doJSON("POST", "/api/v1/repos/core-pr/pulls/"+conflictPrID+"/merge", ownerTok, map[string]any{})
	if code != http.StatusConflict {
		t.Fatalf("expected 409 Conflict on conflicting merge, got status=%d out=%v", code, conflictMergeOut)
	}

	// 4. Test Channel Epoch Rotation + Stale Epoch Rejection
	code, chOut := doJSON("GET", "/api/v1/channels", ownerTok, nil)
	if code != http.StatusOK {
		t.Fatalf("list channels failed: %d", code)
	}
	chID := chOut["channels"].([]any)[0].(map[string]any)["id"].(string)

	code, rotOut := doJSON("POST", "/api/v1/channels/"+chID+"/rotate-epoch", ownerTok, map[string]any{
		"epoch": 2,
		"wrapped_keys": []map[string]any{
			{
				"recipient_device_id":     "dev_alex_1",
				"sender_exchange_pub_key": "PUB_EX_ALEX",
				"wrapped_key_b64":         "WRAPPED_E2_ALEX",
			},
		},
	})
	if code != http.StatusOK || int(rotOut["epoch"].(float64)) != 2 {
		t.Fatalf("rotate epoch failed status=%d out=%v", code, rotOut)
	}
	code, _ = doJSON("POST", "/api/v1/channels/"+chID+"/rotate-epoch", ownerTok, map[string]any{
		"epoch": 2,
		"wrapped_keys": []map[string]any{
			{
				"recipient_device_id":     "dev_alex_1",
				"sender_exchange_pub_key": "PUB_EX_ALEX",
				"wrapped_key_b64":         "STALE",
			},
		},
	})
	if code != http.StatusConflict {
		t.Fatalf("expected 409 Conflict on stale epoch rotation, got %d", code)
	}

	// 5. Test Owner Member Offboarding / Revocation
	code, _ = doJSON("POST", "/api/v1/users/"+memberID+"/revoke", memberTok, map[string]any{})
	if code != http.StatusForbidden {
		t.Fatalf("expected non-owner revoke to return 403, got %d", code)
	}
	code, _ = doJSON("POST", "/api/v1/users/"+memberID+"/revoke", ownerTok, map[string]any{})
	if code != http.StatusOK {
		t.Fatalf("owner revoke failed status=%d", code)
	}

	// Revoked user's active JWT must immediately return 401
	code, _ = doJSON("GET", "/api/v1/channels", memberTok, nil)
	if code != http.StatusUnauthorized {
		t.Fatalf("expected revoked token to fail with 401, got %d", code)
	}
	// Revoked user cannot log in again
	code, _ = doJSON("POST", "/api/v1/auth/login", "", map[string]any{
		"username":         "elena",
		"password":         "member-pass-1234",
		"device_id":        "dev_elena_1",
		"identity_pub_key": "PUB_ID_ELENA",
		"exchange_pub_key": "PUB_EX_ELENA",
		"fingerprint":      "cccc3333dddd4444",
	})
	if code != http.StatusForbidden {
		t.Fatalf("expected revoked login to fail with 403, got %d", code)
	}
	// Revoked user's device must be absent from channel devices
	code, devsOut := doJSON("GET", "/api/v1/channels/"+chID+"/devices", ownerTok, nil)
	if code != http.StatusOK {
		t.Fatalf("list channel devices failed: %d", code)
	}
	for _, item := range devsOut["devices"].([]any) {
		if item.(map[string]any)["user_id"] == memberID {
			t.Fatalf("revoked member device still listed in channel devices!")
		}
	}
}
