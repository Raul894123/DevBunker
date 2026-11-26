package blob_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/Raul894123/DevBunker/internal/blob"
	"github.com/Raul894123/DevBunker/internal/config"
)

func TestLocalStorePutGetAndValidation(t *testing.T) {
	ctx := context.Background()
	store, err := blob.Open(config.MediaConfig{
		Driver:   "local",
		LocalDir: t.TempDir(),
	})
	if err != nil {
		t.Fatalf("open local store: %v", err)
	}
	if store.DriverName() != "local" {
		t.Fatalf("expected driver 'local', got %q", store.DriverName())
	}

	payload := []byte("encrypted-aes-gcm-chunk-bytes-0123456789")
	size, gotSum, err := store.PutChunk(ctx, "blob_abc12345", 0, bytes.NewReader(payload))
	if err != nil {
		t.Fatalf("put chunk: %v", err)
	}
	if size != int64(len(payload)) {
		t.Fatalf("size mismatch: got %d want %d", size, len(payload))
	}
	wantSum := sha256.Sum256(payload)
	if gotSum != hex.EncodeToString(wantSum[:]) {
		t.Fatalf("sha256 mismatch: got %s", gotSum)
	}

	rc, err := store.GetChunk(ctx, "blob_abc12345", 0)
	if err != nil {
		t.Fatalf("get chunk: %v", err)
	}
	defer rc.Close()
	readBack, err := io.ReadAll(rc)
	if err != nil {
		t.Fatalf("read chunk: %v", err)
	}
	if !bytes.Equal(readBack, payload) {
		t.Fatalf("payload mismatch")
	}

	// Reject path traversal
	if _, _, err := store.PutChunk(ctx, "../escape", 0, bytes.NewReader(payload)); err == nil {
		t.Fatalf("expected error on path traversal blob ID")
	}
	if _, err := store.GetChunk(ctx, "blob_abc12345", 99); err != blob.ErrBlobChunkMissing {
		t.Fatalf("expected ErrBlobChunkMissing, got %v", err)
	}
}

func TestS3StoreSigV4RoundTrip(t *testing.T) {
	ctx := context.Background()
	var mu sync.Mutex
	objects := make(map[string][]byte)

	mockS3 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth := r.Header.Get("Authorization")
		if !strings.HasPrefix(auth, "AWS4-HMAC-SHA256 Credential=testkey/") || !strings.Contains(auth, "Signature=") {
			http.Error(w, "missing SigV4 header", http.StatusForbidden)
			return
		}
		if r.Header.Get("x-amz-content-sha256") == "" || r.Header.Get("x-amz-date") == "" {
			http.Error(w, "missing x-amz headers", http.StatusBadRequest)
			return
		}

		switch r.Method {
		case http.MethodPut:
			body, _ := io.ReadAll(r.Body)
			sum := sha256.Sum256(body)
			if r.Header.Get("x-amz-content-sha256") != hex.EncodeToString(sum[:]) {
				http.Error(w, "payload hash mismatch", http.StatusBadRequest)
				return
			}
			mu.Lock()
			objects[r.URL.Path] = body
			mu.Unlock()
			w.WriteHeader(http.StatusOK)

		case http.MethodGet:
			mu.Lock()
			data, ok := objects[r.URL.Path]
			mu.Unlock()
			if !ok {
				http.NotFound(w, r)
				return
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(data)

		default:
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		}
	}))
	defer mockS3.Close()

	store, err := blob.Open(config.MediaConfig{
		Driver: "s3",
		S3: config.S3Config{
			Endpoint:  mockS3.URL,
			Bucket:    "devbunker-test",
			Region:    "us-east-1",
			AccessKey: "testkey",
			SecretKey: "testsecret",
			PathStyle: true,
		},
	})
	if err != nil {
		t.Fatalf("open s3 store: %v", err)
	}

	chunk := []byte("chunk-ciphertext-via-sigv4-s3")
	n, _, err := store.PutChunk(ctx, "blob_s3_0001", 2, bytes.NewReader(chunk))
	if err != nil || n != int64(len(chunk)) {
		t.Fatalf("s3 put chunk failed: n=%d err=%v", n, err)
	}

	rc, err := store.GetChunk(ctx, "blob_s3_0001", 2)
	if err != nil {
		t.Fatalf("s3 get chunk failed: %v", err)
	}
	defer rc.Close()
	got, _ := io.ReadAll(rc)
	if !bytes.Equal(got, chunk) {
		t.Fatalf("s3 roundtrip bytes mismatch")
	}
}
