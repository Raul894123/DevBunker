package config

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/BurntSushi/toml"
)

// Config holds the complete self-hosted DevBunker node configuration.
type Config struct {
	Server   ServerConfig   `toml:"server"`
	Git      GitConfig      `toml:"git"`
	Database DatabaseConfig `toml:"database"`
	Media    MediaConfig    `toml:"media"`
	Security SecurityConfig `toml:"security"`
}

type ServerConfig struct {
	Host      string `toml:"host"`
	HTTPPort  int    `toml:"http_port"`
	Domain    string `toml:"domain"`
	DataDir   string `toml:"data_dir"`
	AirGapped bool   `toml:"air_gapped"`
}

type GitConfig struct {
	Enabled    bool   `toml:"enabled"`
	ReposDir   string `toml:"repos_dir"`
	SSHEnabled bool   `toml:"ssh_enabled"`
	SSHPort    int    `toml:"ssh_port"`
	SSHHostKey string `toml:"ssh_host_key"`
}

type DatabaseConfig struct {
	Driver       string `toml:"driver"` // "sqlite" or "postgres"
	SQLitePath   string `toml:"sqlite_path"`
	PostgresDSN  string `toml:"postgres_dsn"`
	MaxOpenConns int    `toml:"max_open_conns"`
}

type MediaConfig struct {
	Driver          string   `toml:"driver"` // "local" or "s3"
	LocalDir        string   `toml:"local_dir"`
	MaxAttachmentMB int      `toml:"max_attachment_mb"`
	ChunkSizeMB     int      `toml:"chunk_size_mb"`
	S3              S3Config `toml:"s3"`
}

type S3Config struct {
	Endpoint  string `toml:"endpoint"`
	Bucket    string `toml:"bucket"`
	Region    string `toml:"region"`
	AccessKey string `toml:"access_key"`
	SecretKey string `toml:"secret_key"`
	PathStyle bool   `toml:"path_style"`
}

type SecurityConfig struct {
	DefaultCipherSuite string `toml:"default_cipher_suite"`
	RegistrationMode   string `toml:"registration_mode"` // "open" or "invite_only"
	TokenSecretPath    string `toml:"token_secret_path"`
}

// Default returns a safe zero-config default setup using embedded SQLite.
func Default() Config {
	dataDir := "./data"
	return Config{
		Server: ServerConfig{
			Host:      "0.0.0.0",
			HTTPPort:  8080,
			Domain:    "localhost",
			DataDir:   dataDir,
			AirGapped: true,
		},
		Git: GitConfig{
			Enabled:    true,
			ReposDir:   filepath.Join(dataDir, "repos"),
			SSHEnabled: true,
			SSHPort:    2222,
			SSHHostKey: filepath.Join(dataDir, "ssh", "devbunker_ed25519"),
		},
		Database: DatabaseConfig{
			Driver:       "sqlite",
			SQLitePath:   filepath.Join(dataDir, "devbunker.db"),
			PostgresDSN:  "postgres://devbunker:secret@127.0.0.1:5432/devbunker?sslmode=disable",
			MaxOpenConns: 25,
		},
		Media: MediaConfig{
			Driver:          "local",
			LocalDir:        filepath.Join(dataDir, "blobs"),
			MaxAttachmentMB: 512,
			ChunkSizeMB:     4,
			S3: S3Config{
				Endpoint:  "https://minio.internal.lan:9000",
				Bucket:    "devbunker-e2ee-blobs",
				Region:    "us-east-1",
				PathStyle: true,
			},
		},
		Security: SecurityConfig{
			DefaultCipherSuite: "MLS_128_X25519_AES256GCM_SHA256_Ed25519",
			RegistrationMode:   "invite_only",
			TokenSecretPath:    filepath.Join(dataDir, "auth.secret"),
		},
	}
}

// Load reads TOML configuration from path (if present) and applies DEVBUNKER_* env overrides.
func Load(path string) (Config, error) {
	cfg := Default()
	if path != "" {
		if _, err := os.Stat(path); err == nil {
			if _, err := toml.DecodeFile(path, &cfg); err != nil {
				return cfg, fmt.Errorf("parse config %s: %w", path, err)
			}
		}
	}
	applyEnvOverrides(&cfg)
	if err := cfg.Validate(); err != nil {
		return cfg, err
	}
	return cfg, nil
}

func applyEnvOverrides(cfg *Config) {
	if v := os.Getenv("DEVBUNKER_SERVER_HOST"); v != "" {
		cfg.Server.Host = v
	}
	if v := os.Getenv("DEVBUNKER_SERVER_HTTP_PORT"); v != "" {
		if p, err := strconv.Atoi(v); err == nil {
			cfg.Server.HTTPPort = p
		}
	}
	if v := os.Getenv("DEVBUNKER_SERVER_AIR_GAPPED"); v != "" {
		cfg.Server.AirGapped = strings.EqualFold(v, "true") || v == "1"
	}
	if v := os.Getenv("DEVBUNKER_DATABASE_DRIVER"); v != "" {
		cfg.Database.Driver = strings.ToLower(strings.TrimSpace(v))
	}
	if v := os.Getenv("DEVBUNKER_DATABASE_SQLITE_PATH"); v != "" {
		cfg.Database.SQLitePath = v
	}
	if v := os.Getenv("DEVBUNKER_DATABASE_POSTGRES_DSN"); v != "" {
		cfg.Database.PostgresDSN = v
	}
	if v := os.Getenv("DEVBUNKER_MEDIA_DRIVER"); v != "" {
		cfg.Media.Driver = strings.ToLower(strings.TrimSpace(v))
	}
	if v := os.Getenv("DEVBUNKER_MEDIA_S3_ENDPOINT"); v != "" {
		cfg.Media.S3.Endpoint = v
	}
	if v := os.Getenv("DEVBUNKER_MEDIA_S3_BUCKET"); v != "" {
		cfg.Media.S3.Bucket = v
	}
	if v := os.Getenv("DEVBUNKER_MEDIA_S3_REGION"); v != "" {
		cfg.Media.S3.Region = v
	}
	if v := os.Getenv("DEVBUNKER_MEDIA_S3_ACCESS_KEY"); v != "" {
		cfg.Media.S3.AccessKey = v
	}
	if v := os.Getenv("DEVBUNKER_MEDIA_S3_SECRET_KEY"); v != "" {
		cfg.Media.S3.SecretKey = v
	}
	if v := os.Getenv("DEVBUNKER_SECURITY_REGISTRATION_MODE"); v != "" {
		cfg.Security.RegistrationMode = strings.ToLower(strings.TrimSpace(v))
	}
}

// Validate verifies driver names and required settings.
func (c Config) Validate() error {
	switch c.Database.Driver {
	case "sqlite":
		if strings.TrimSpace(c.Database.SQLitePath) == "" {
			return fmt.Errorf("database.sqlite_path cannot be empty when driver is sqlite")
		}
	case "postgres":
		if strings.TrimSpace(c.Database.PostgresDSN) == "" {
			return fmt.Errorf("database.postgres_dsn cannot be empty when driver is postgres")
		}
	default:
		return fmt.Errorf("unsupported database.driver %q (expected sqlite or postgres)", c.Database.Driver)
	}

	switch c.Media.Driver {
	case "local", "s3":
	default:
		return fmt.Errorf("unsupported media.driver %q (expected local or s3)", c.Media.Driver)
	}

	if c.Server.HTTPPort < 1 || c.Server.HTTPPort > 65535 {
		return fmt.Errorf("invalid server.http_port %d", c.Server.HTTPPort)
	}
	return nil
}

// WriteDefaultTOML writes a documented default configuration file if it does not already exist.
func WriteDefaultTOML(path string) error {
	content := `# DevBunker Self-Hosted Node Configuration
# Zero telemetry - Zero cloud dependencies - 100% under your control

[server]
host = "0.0.0.0"
http_port = 8080
domain = "localhost"
data_dir = "./data"
air_gapped = true

[git]
enabled = true
repos_dir = "./data/repos"
ssh_enabled = true
ssh_port = 2222
ssh_host_key = "./data/ssh/devbunker_ed25519"

[database]
# Instant switch: "sqlite" (2-50 devs) or "postgres" (50-500+ devs)
driver = "sqlite"
sqlite_path = "./data/devbunker.db"
postgres_dsn = "postgres://devbunker:secret@127.0.0.1:5432/devbunker?sslmode=disable"
max_open_conns = 25

[media]
# Instant switch: "local" or "s3"
driver = "local"
local_dir = "./data/blobs"
max_attachment_mb = 512
chunk_size_mb = 4

[media.s3]
endpoint = "https://minio.internal.lan:9000"
bucket = "devbunker-e2ee-blobs"
region = "us-east-1"
access_key = ""
secret_key = ""
path_style = true

[security]
default_cipher_suite = "MLS_128_X25519_AES256GCM_SHA256_Ed25519"
# First registered user becomes owner; subsequent users need an invite in "invite_only" mode
registration_mode = "invite_only"
token_secret_path = "./data/auth.secret"
`
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, []byte(content), 0o600)
}
