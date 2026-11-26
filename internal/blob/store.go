package blob

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/Raul894123/DevBunker/internal/config"
)

var validBlobIDRe = regexp.MustCompile(`^[a-zA-Z0-9_-]{8,64}$`)

var (
	ErrInvalidBlobID    = errors.New("invalid blob id")
	ErrInvalidChunkIdx  = errors.New("invalid chunk index")
	ErrBlobChunkMissing = errors.New("encrypted blob chunk not found")
)

// Store abstracts encrypted chunk storage across LocalFS and S3/MinIO object stores.
type Store interface {
	DriverName() string
	PutChunk(ctx context.Context, blobID string, chunkIndex int, r io.Reader) (size int64, sha256Hex string, err error)
	GetChunk(ctx context.Context, blobID string, chunkIndex int) (io.ReadCloser, error)
}

// Open constructs a LocalStore or S3Store from MediaConfig.
func Open(cfg config.MediaConfig) (Store, error) {
	switch strings.ToLower(strings.TrimSpace(cfg.Driver)) {
	case "", "local":
		dir := cfg.LocalDir
		if dir == "" {
			dir = "./data/blobs"
		}
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, fmt.Errorf("create local blob dir: %w", err)
		}
		return &LocalStore{rootDir: dir}, nil

	case "s3":
		return NewS3Store(cfg.S3)

	default:
		return nil, fmt.Errorf("unsupported media driver %q", cfg.Driver)
	}
}

func validateTarget(blobID string, chunkIndex int) error {
	if !validBlobIDRe.MatchString(blobID) {
		return ErrInvalidBlobID
	}
	if chunkIndex < 0 || chunkIndex >= 10000 {
		return ErrInvalidChunkIdx
	}
	return nil
}

// LocalStore persists encrypted media chunks as content-prefixed files on local disk.
type LocalStore struct {
	rootDir string
}

func (l *LocalStore) DriverName() string { return "local" }

func (l *LocalStore) chunkPath(blobID string, chunkIndex int) (string, error) {
	if err := validateTarget(blobID, chunkIndex); err != nil {
		return "", err
	}
	prefix := strings.ToLower(blobID[:2])
	return filepath.Join(l.rootDir, prefix, blobID, fmt.Sprintf("chunk_%d.enc", chunkIndex)), nil
}

func (l *LocalStore) PutChunk(_ context.Context, blobID string, chunkIndex int, r io.Reader) (int64, string, error) {
	dstPath, err := l.chunkPath(blobID, chunkIndex)
	if err != nil {
		return 0, "", err
	}
	dir := filepath.Dir(dstPath)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return 0, "", err
	}

	tmp, err := os.CreateTemp(dir, "chunk-*.tmp")
	if err != nil {
		return 0, "", err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	hasher := sha256.New()
	n, err := io.Copy(io.MultiWriter(tmp, hasher), r)
	if err != nil {
		_ = tmp.Close()
		return 0, "", err
	}
	if err := tmp.Close(); err != nil {
		return 0, "", err
	}
	if err := os.Rename(tmpPath, dstPath); err != nil {
		return 0, "", err
	}
	cleanup = false
	return n, hex.EncodeToString(hasher.Sum(nil)), nil
}

func (l *LocalStore) GetChunk(_ context.Context, blobID string, chunkIndex int) (io.ReadCloser, error) {
	srcPath, err := l.chunkPath(blobID, chunkIndex)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(srcPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, ErrBlobChunkMissing
		}
		return nil, err
	}
	return f, nil
}

// S3Store implements pure-Go AWS SigV4 encrypted chunk uploads & reads for MinIO, Ceph, Garage, and AWS S3.
type S3Store struct {
	baseURL   *url.URL
	bucket    string
	region    string
	accessKey string
	secretKey string
	pathStyle bool
	client    *http.Client
}

func NewS3Store(cfg config.S3Config) (*S3Store, error) {
	endpoint := strings.TrimRight(strings.TrimSpace(cfg.Endpoint), "/")
	if endpoint == "" {
		return nil, errors.New("media.s3.endpoint is required")
	}
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return nil, fmt.Errorf("invalid s3 endpoint %q", cfg.Endpoint)
	}
	bucket := strings.TrimSpace(cfg.Bucket)
	if bucket == "" {
		return nil, errors.New("media.s3.bucket is required")
	}
	region := strings.TrimSpace(cfg.Region)
	if region == "" {
		region = "us-east-1"
	}
	return &S3Store{
		baseURL:   u,
		bucket:    bucket,
		region:    region,
		accessKey: strings.TrimSpace(cfg.AccessKey),
		secretKey: strings.TrimSpace(cfg.SecretKey),
		pathStyle: cfg.PathStyle,
		client:    &http.Client{Timeout: 90 * time.Second},
	}, nil
}

func (s *S3Store) DriverName() string { return "s3" }

func (s *S3Store) objectURL(blobID string, chunkIndex int) (fullURL string, host string, canonicalURI string, err error) {
	if err := validateTarget(blobID, chunkIndex); err != nil {
		return "", "", "", err
	}
	keyPath := fmt.Sprintf("blobs/%s/chunk_%d.enc", blobID, chunkIndex)
	basePath := strings.TrimRight(s.baseURL.Path, "/")
	if s.pathStyle {
		canonicalURI = fmt.Sprintf("%s/%s/%s", basePath, s.bucket, keyPath)
		host = s.baseURL.Host
	} else {
		canonicalURI = fmt.Sprintf("%s/%s", basePath, keyPath)
		host = s.bucket + "." + s.baseURL.Host
	}
	if !strings.HasPrefix(canonicalURI, "/") {
		canonicalURI = "/" + canonicalURI
	}
	fullURL = fmt.Sprintf("%s://%s%s", s.baseURL.Scheme, host, canonicalURI)
	return fullURL, host, canonicalURI, nil
}

func (s *S3Store) signRequest(req *http.Request, host, canonicalURI, payloadHash string, now time.Time) {
	amzDate := now.UTC().Format("20060102T150405Z")
	dateStamp := amzDate[:8]

	req.Host = host
	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("x-amz-content-sha256", payloadHash)

	if s.accessKey == "" || s.secretKey == "" {
		return
	}

	canonicalHeaders := fmt.Sprintf("host:%s\nx-amz-content-sha256:%s\nx-amz-date:%s\n", host, payloadHash, amzDate)
	signedHeaders := "host;x-amz-content-sha256;x-amz-date"
	canonicalRequest := strings.Join([]string{
		req.Method,
		canonicalURI,
		"",
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	}, "\n")

	crSum := sha256.Sum256([]byte(canonicalRequest))
	scope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, s.region)
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		scope,
		hex.EncodeToString(crSum[:]),
	}, "\n")

	signingKey := deriveSigV4Key(s.secretKey, dateStamp, s.region, "s3")
	sig := hex.EncodeToString(hmacSHA256(signingKey, []byte(stringToSign)))

	auth := fmt.Sprintf("AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		s.accessKey, scope, signedHeaders, sig)
	req.Header.Set("Authorization", auth)
}

func (s *S3Store) PutChunk(ctx context.Context, blobID string, chunkIndex int, r io.Reader) (int64, string, error) {
	data, err := io.ReadAll(r)
	if err != nil {
		return 0, "", err
	}
	sum := sha256.Sum256(data)
	sumHex := hex.EncodeToString(sum[:])

	fullURL, host, canonicalURI, err := s.objectURL(blobID, chunkIndex)
	if err != nil {
		return 0, "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, fullURL, bytes.NewReader(data))
	if err != nil {
		return 0, "", err
	}
	req.ContentLength = int64(len(data))
	req.Header.Set("Content-Type", "application/octet-stream")
	s.signRequest(req, host, canonicalURI, sumHex, time.Now())

	resp, err := s.client.Do(req)
	if err != nil {
		return 0, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return 0, "", fmt.Errorf("s3 put chunk failed (%d): %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	return int64(len(data)), sumHex, nil
}

func (s *S3Store) GetChunk(ctx context.Context, blobID string, chunkIndex int) (io.ReadCloser, error) {
	fullURL, host, canonicalURI, err := s.objectURL(blobID, chunkIndex)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fullURL, nil)
	if err != nil {
		return nil, err
	}
	emptyHash := "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
	s.signRequest(req, host, canonicalURI, emptyHash, time.Now())

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode == http.StatusNotFound {
		resp.Body.Close()
		return nil, ErrBlobChunkMissing
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		resp.Body.Close()
		return nil, fmt.Errorf("s3 get chunk failed (%d): %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	return resp.Body, nil
}

func hmacSHA256(key, data []byte) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write(data)
	return mac.Sum(nil)
}

func deriveSigV4Key(secretKey, dateStamp, region, service string) []byte {
	kDate := hmacSHA256([]byte("AWS4"+secretKey), []byte(dateStamp))
	kRegion := hmacSHA256(kDate, []byte(region))
	kService := hmacSHA256(kRegion, []byte(service))
	return hmacSHA256(kService, []byte("aws4_request"))
}
