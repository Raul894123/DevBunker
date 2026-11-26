package server_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"testing/fstest"
	"time"

	"github.com/Raul894123/DevBunker/internal/auth"
	"github.com/Raul894123/DevBunker/internal/config"
	"github.com/Raul894123/DevBunker/internal/server"
	"github.com/Raul894123/DevBunker/internal/storage"
)

func TestFullOnboardingInviteAndEncryptedMessagingFlow(t *testing.T) {
	tmp := t.TempDir()
	cfg := config.Default()
	cfg.Server.DataDir = tmp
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

	tokens, err := auth.LoadOrCreateTokenManager(cfg.Security.TokenSecretPath, time.Hour)
	if err != nil {
		t.Fatalf("token manager: %v", err)
	}

	mockUI := fstest.MapFS{
		"index.html": {Data: []byte("<html><body>DevBunker UI</body></html>")},
	}

	srv := server.New(cfg, store, tokens, mockUI)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	// 1. Register first user -> automatically becomes Owner and bootstraps #general & #code-drops
	regBody, _ := json.Marshal(map[string]any{
		"username":         "raul",
		"display_name":     "Raul",
		"password":         "super-secret-pass-123",
		"device_id":        "dev_owner_1",
		"identity_pub_key": "PUB_ID_OWNER",
		"exchange_pub_key": "PUB_EX_OWNER",
		"fingerprint":      "112233445566",
	})
	resp, err := http.Post(ts.URL+"/api/v1/auth/register", "application/json", bytes.NewReader(regBody))
	if err != nil {
		t.Fatalf("register owner request: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 Created, got %d", resp.StatusCode)
	}
	if csp := resp.Header.Get("Content-Security-Policy"); csp == "" {
		t.Fatalf("expected strict air-gapped Content-Security-Policy header")
	}

	var ownerAuth struct {
		Token string       `json:"token"`
		User  storage.User `json:"user"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&ownerAuth); err != nil {
		t.Fatalf("decode owner auth: %v", err)
	}
	if ownerAuth.User.Role != "owner" {
		t.Fatalf("expected first user role 'owner', got %q", ownerAuth.User.Role)
	}

	// 2. Uninvited second user must be blocked in invite_only mode
	uninvitedBody, _ := json.Marshal(map[string]any{
		"username":         "intruder",
		"password":         "super-secret-pass-123",
		"device_id":        "dev_intruder",
		"identity_pub_key": "PUB_ID_2",
		"exchange_pub_key": "PUB_EX_2",
		"fingerprint":      "aabbcc",
	})
	resp2, err := http.Post(ts.URL+"/api/v1/auth/register", "application/json", bytes.NewReader(uninvitedBody))
	if err != nil {
		t.Fatalf("uninvited request: %v", err)
	}
	resp2.Body.Close()
	if resp2.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 Forbidden without invite, got %d", resp2.StatusCode)
	}

	// 3. Owner generates invite code -> teammate joins -> posts E2EE message in #code-drops
	invReq, _ := http.NewRequest("POST", ts.URL+"/api/v1/invites", bytes.NewBufferString(`{"max_uses":5}`))
	invReq.Header.Set("Authorization", "Bearer "+ownerAuth.Token)
	invResp, err := http.DefaultClient.Do(invReq)
	if err != nil || invResp.StatusCode != http.StatusCreated {
		t.Fatalf("create invite failed: err=%v status=%v", err, invResp)
	}
	var inv storage.Invite
	_ = json.NewDecoder(invResp.Body).Decode(&inv)
	invResp.Body.Close()

	memberBody, _ := json.Marshal(map[string]any{
		"username":         "katya",
		"display_name":     "Katya Crypto",
		"password":         "another-strong-pass-456",
		"invite_code":      inv.Code,
		"device_id":        "dev_katya_1",
		"identity_pub_key": "PUB_ID_KATYA",
		"exchange_pub_key": "PUB_EX_KATYA",
		"fingerprint":      "998877665544",
	})
	resp3, err := http.Post(ts.URL+"/api/v1/auth/register", "application/json", bytes.NewReader(memberBody))
	if err != nil || resp3.StatusCode != http.StatusCreated {
		t.Fatalf("register invited teammate failed: err=%v status=%d", err, resp3.StatusCode)
	}
	var memberAuth struct {
		Token string `json:"token"`
	}
	_ = json.NewDecoder(resp3.Body).Decode(&memberAuth)
	resp3.Body.Close()

	// 4. Fetch channels and send an E2EE envelope
	chReq, _ := http.NewRequest("GET", ts.URL+"/api/v1/channels", nil)
	chReq.Header.Set("Authorization", "Bearer "+memberAuth.Token)
	chResp, err := http.DefaultClient.Do(chReq)
	if err != nil {
		t.Fatalf("list channels: %v", err)
	}
	var chData struct {
		Channels []storage.Channel `json:"channels"`
	}
	_ = json.NewDecoder(chResp.Body).Decode(&chData)
	chResp.Body.Close()
	if len(chData.Channels) < 2 {
		t.Fatalf("expected default channels, got %d", len(chData.Channels))
	}

	targetCh := chData.Channels[1].ID
	msgPayload, _ := json.Marshal(map[string]any{
		"epoch":               1,
		"cipher_suite":        "MLS_128_ECDH_P256_AES256GCM_SHA256_ECDSA",
		"ciphertext_envelope": "BASE64_OPAQUE_AES_GCM_ENVELOPE",
		"signature_b64":       "BASE64_ECDSA_SIG",
		"has_code_snippet":    true,
	})
	postReq, _ := http.NewRequest("POST", ts.URL+"/api/v1/channels/"+targetCh+"/messages", bytes.NewReader(msgPayload))
	postReq.Header.Set("Authorization", "Bearer "+memberAuth.Token)
	postResp, err := http.DefaultClient.Do(postReq)
	if err != nil || postResp.StatusCode != http.StatusCreated {
		t.Fatalf("post encrypted message failed: err=%v status=%d", err, postResp.StatusCode)
	}
	postResp.Body.Close()
}
