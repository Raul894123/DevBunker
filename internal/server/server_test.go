package server_test

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"fmt"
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
	tokens, err := auth.LoadOrCreateTokenManager(cfg.Security.TokenSecretPath, time.Hour)
	if err != nil {
		t.Fatalf("token manager: %v", err)
	}

	mockUI := fstest.MapFS{
		"index.html": {Data: []byte("<html><body>DevBunker UI</body></html>")},
	}

	srv := server.New(cfg, store, forge, tokens, mockUI)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	password := "super-secret-pass-123"
	regBody, _ := json.Marshal(map[string]any{
		"username":         "raul",
		"display_name":     "Raul",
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
		authedCloneURL := fmt.Sprintf("http://raul:%s@%s/git/engine-x.git", url.PathEscape(password), parsedURL.Host)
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
			{"config", "user.name", "Raul"},
			{"config", "user.email", "raul@devbunker.local"},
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
	pubLine := strings.TrimSpace(string(ssh.MarshalAuthorizedKey(sshPub))) + " raul@workstation"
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
}
