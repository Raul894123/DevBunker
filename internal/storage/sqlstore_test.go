package storage_test

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/Raul894123/DevBunker/internal/auth"
	"github.com/Raul894123/DevBunker/internal/storage"
)

func TestSQLiteLifecycleAndEngineSwitchIntegrity(t *testing.T) {
	ctx := context.Background()
	tmpDir := t.TempDir()

	srcPath := filepath.Join(tmpDir, "source.db")
	src, err := storage.Open("sqlite", srcPath, "", 1)
	if err != nil {
		t.Fatalf("open source sqlite: %v", err)
	}
	defer src.Close()

	if err := src.Migrate(ctx); err != nil {
		t.Fatalf("migrate source: %v", err)
	}

	pwHash, err := auth.HashPassword("correct-horse-battery-staple")
	if err != nil {
		t.Fatalf("hash password: %v", err)
	}
	ok, err := auth.VerifyPassword("correct-horse-battery-staple", pwHash)
	if err != nil || !ok {
		t.Fatalf("verify password failed: ok=%v err=%v", ok, err)
	}

	now := time.Now().UnixMilli()
	user := storage.User{
		ID:           "usr_1",
		Username:     "alex",
		DisplayName:  "Alex Lead",
		PasswordHash: pwHash,
		Role:         "owner",
		CreatedAt:    now,
	}
	if err := src.CreateUser(ctx, user); err != nil {
		t.Fatalf("create user: %v", err)
	}

	dev := storage.Device{
		ID:             "dev_1",
		UserID:         user.ID,
		Label:          "Workstation",
		IdentityPubKey: "MCowBQYDK2VwAyEAtestidentitykey",
		ExchangePubKey: "MCowBQYDK2VuAyEAtestexchangekey",
		Fingerprint:    "a1b2c3d4e5f60718",
		CreatedAt:      now,
	}
	if err := src.UpsertDevice(ctx, dev); err != nil {
		t.Fatalf("upsert device: %v", err)
	}

	ch := storage.Channel{
		ID:           "ch_general",
		Slug:         "general",
		Topic:        "Core E2EE channel",
		Kind:         "repo",
		CurrentEpoch: 1,
		CipherSuite:  "MLS_128_X25519_AES256GCM_SHA256_Ed25519",
		CreatedBy:    user.ID,
		CreatedAt:    now,
	}
	if err := src.CreateChannel(ctx, ch); err != nil {
		t.Fatalf("create channel: %v", err)
	}
	if err := src.AddChannelMember(ctx, ch.ID, user.ID, now); err != nil {
		t.Fatalf("add channel member: %v", err)
	}

	err = src.SaveWrappedEpochKeys(ctx, []storage.WrappedEpochKey{
		{
			ChannelID:        ch.ID,
			Epoch:            1,
			RecipientDevice:  dev.ID,
			SenderDevice:     dev.ID,
			SenderExchangePK: dev.ExchangePubKey,
			WrappedKeyB64:    "d3JhcHBlZC1hZXMtMjU2LWtleQ==",
			CreatedAt:        now,
		},
	})
	if err != nil {
		t.Fatalf("save wrapped epoch keys: %v", err)
	}

	storedMsg, err := src.AppendEncryptedMessage(ctx, storage.EncryptedMessage{
		ID:                 "msg_1",
		ChannelID:          ch.ID,
		SenderUserID:       user.ID,
		SenderDeviceID:     dev.ID,
		Epoch:              1,
		CipherSuite:        ch.CipherSuite,
		CiphertextEnvelope: "eyJub25jZSI6ImFiYyIsImN0IjoieHl6In0=",
		SignatureB64:       "c2lnbmF0dXJl",
		HasCodeSnippet:     true,
		CreatedAt:          now,
	})
	if err != nil {
		t.Fatalf("append encrypted message: %v", err)
	}
	if storedMsg.SeqID != 1 {
		t.Fatalf("expected SeqID 1, got %d", storedMsg.SeqID)
	}

	// Create a repository and a Pull Request so snapshot parity covers PRs
	if err := src.CreateRepository(ctx, storage.Repository{
		ID:            "repo_1",
		Slug:          "core-repo",
		Description:   "Core",
		DefaultBranch: "main",
		IsPrivate:     true,
		CreatedBy:     user.ID,
		CreatedAt:     now,
		UpdatedAt:     now,
	}); err != nil {
		t.Fatalf("create repo: %v", err)
	}
	if _, err := src.CreatePullRequest(ctx, storage.PullRequest{
		ID:           "pr_1",
		RepoSlug:     "core-repo",
		Title:        "feat: test pr",
		Description:  "snapshot check",
		SourceBranch: "feat/x",
		TargetBranch: "main",
		Status:       "open",
		AuthorUserID: user.ID,
		CreatedAt:    now,
		UpdatedAt:    now,
	}); err != nil {
		t.Fatalf("create pull request: %v", err)
	}

	// Test lossless ExportSnapshot -> ImportSnapshot migration engine
	snap, err := src.ExportSnapshot(ctx)
	if err != nil {
		t.Fatalf("export snapshot: %v", err)
	}
	if len(snap.Messages) != 1 || len(snap.PullRequests) != 1 || snap.CiphertextSHA256 == "" {
		t.Fatalf("unexpected snapshot contents: %+v", snap)
	}

	dstPath := filepath.Join(tmpDir, "target.db")
	dst, err := storage.Open("sqlite", dstPath, "", 1)
	if err != nil {
		t.Fatalf("open dst sqlite: %v", err)
	}
	defer dst.Close()

	if err := dst.ImportSnapshot(ctx, snap); err != nil {
		t.Fatalf("import snapshot failed: %v", err)
	}

	msgs, err := dst.ListEncryptedMessages(ctx, ch.ID, 0, 50)
	if err != nil {
		t.Fatalf("list migrated messages: %v", err)
	}
	if len(msgs) != 1 || msgs[0].CiphertextEnvelope != storedMsg.CiphertextEnvelope || !msgs[0].HasCodeSnippet {
		t.Fatalf("migrated message mismatch: %+v", msgs)
	}

	pulls, err := dst.ListPullRequests(ctx, "core-repo")
	if err != nil {
		t.Fatalf("list migrated pull requests: %v", err)
	}
	if len(pulls) != 1 || pulls[0].Title != "feat: test pr" || pulls[0].Number != 1 {
		t.Fatalf("migrated PR mismatch: %+v", pulls)
	}
}
