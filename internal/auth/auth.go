package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/crypto/argon2"
)

const (
	argonTime    uint32 = 3
	argonMemory  uint32 = 64 * 1024 // 64 MiB
	argonThreads uint8  = 4
	argonKeyLen  uint32 = 32
	saltLen             = 16
)

var (
	ErrInvalidToken       = errors.New("invalid or expired authentication token")
	ErrInvalidCredentials = errors.New("invalid username or password")
)

// HashPassword computes a PHC-formatted Argon2id password hash.
func HashPassword(password string) (string, error) {
	salt := make([]byte, saltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("generate salt: %w", err)
	}
	hash := argon2.IDKey([]byte(password), salt, argonTime, argonMemory, argonThreads, argonKeyLen)
	b64Salt := base64.RawStdEncoding.EncodeToString(salt)
	b64Hash := base64.RawStdEncoding.EncodeToString(hash)
	encoded := fmt.Sprintf("$argon2id$v=19$m=%d,t=%d,p=%d$%s$%s",
		argonMemory, argonTime, argonThreads, b64Salt, b64Hash)
	return encoded, nil
}

// VerifyPassword verifies a plaintext password against a PHC Argon2id hash in constant time.
func VerifyPassword(password, encodedHash string) (bool, error) {
	parts := strings.Split(encodedHash, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false, errors.New("unsupported password hash format")
	}

	var memory, timeCost uint32
	var threads uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &timeCost, &threads); err != nil {
		return false, fmt.Errorf("parse argon2 params: %w", err)
	}

	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil {
		return false, fmt.Errorf("decode salt: %w", err)
	}
	expectedHash, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil {
		return false, fmt.Errorf("decode hash: %w", err)
	}

	computed := argon2.IDKey([]byte(password), salt, timeCost, memory, threads, uint32(len(expectedHash)))
	return subtle.ConstantTimeCompare(computed, expectedHash) == 1, nil
}

// Claims represents signed session token claims.
type Claims struct {
	UserID   string `json:"uid"`
	DeviceID string `json:"did"`
	Username string `json:"usr"`
	Role     string `json:"rol"`
	Exp      int64  `json:"exp"`
}

// TokenManager signs and verifies HMAC-SHA256 session tokens without external state.
type TokenManager struct {
	secret []byte
	ttl    time.Duration
}

// LoadOrCreateTokenManager loads a 32-byte key from disk or generates a fresh CSPRNG key.
func LoadOrCreateTokenManager(secretPath string, ttl time.Duration) (*TokenManager, error) {
	if secretPath != "" {
		if data, err := os.ReadFile(secretPath); err == nil && len(data) >= 32 {
			return &TokenManager{secret: data, ttl: ttl}, nil
		}
		if err := os.MkdirAll(filepath.Dir(secretPath), 0o700); err != nil {
			return nil, fmt.Errorf("create secret dir: %w", err)
		}
		secret := make([]byte, 32)
		if _, err := rand.Read(secret); err != nil {
			return nil, fmt.Errorf("generate token secret: %w", err)
		}
		if err := os.WriteFile(secretPath, secret, 0o600); err != nil {
			return nil, fmt.Errorf("write token secret: %w", err)
		}
		return &TokenManager{secret: secret, ttl: ttl}, nil
	}

	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return nil, err
	}
	return &TokenManager{secret: secret, ttl: ttl}, nil
}

// Issue creates a signed compact token for an authenticated user device.
func (tm *TokenManager) Issue(userID, deviceID, username, role string) (string, error) {
	claims := Claims{
		UserID:   userID,
		DeviceID: deviceID,
		Username: username,
		Role:     role,
		Exp:      time.Now().Add(tm.ttl).Unix(),
	}
	payload, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	b64Payload := base64.RawURLEncoding.EncodeToString(payload)
	sig := tm.sign(b64Payload)
	return b64Payload + "." + base64.RawURLEncoding.EncodeToString(sig), nil
}

// Verify checks signature authenticity and expiration in constant time.
func (tm *TokenManager) Verify(token string) (*Claims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return nil, ErrInvalidToken
	}
	gotSig, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, ErrInvalidToken
	}
	wantSig := tm.sign(parts[0])
	if subtle.ConstantTimeCompare(gotSig, wantSig) != 1 {
		return nil, ErrInvalidToken
	}

	payload, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, ErrInvalidToken
	}
	var claims Claims
	if err := json.Unmarshal(payload, &claims); err != nil {
		return nil, ErrInvalidToken
	}
	if time.Now().Unix() > claims.Exp {
		return nil, ErrInvalidToken
	}
	return &claims, nil
}

func (tm *TokenManager) sign(b64Payload string) []byte {
	mac := hmac.New(sha256.New, tm.secret)
	mac.Write([]byte(b64Payload))
	return mac.Sum(nil)
}

// GenerateRandomCode generates a URL-safe human-friendly invite or ID token.
func GenerateRandomCode(byteLen int) (string, error) {
	buf := make([]byte, byteLen)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}
