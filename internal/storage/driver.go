package storage

import (
	"context"
	"errors"
)

var (
	ErrNotFound      = errors.New("record not found")
	ErrAlreadyExists = errors.New("record already exists")
	ErrInvalidInvite = errors.New("invite code is invalid or already used")
)

type User struct {
	ID           string `json:"id"`
	Username     string `json:"username"`
	DisplayName  string `json:"display_name"`
	PasswordHash string `json:"password_hash,omitempty"`
	Role         string `json:"role"` // "owner", "admin", "member"
	CreatedAt    int64  `json:"created_at"`
}

type Device struct {
	ID             string `json:"id"`
	UserID         string `json:"user_id"`
	Username       string `json:"username,omitempty"`
	DisplayName    string `json:"display_name,omitempty"`
	Label          string `json:"label"`
	IdentityPubKey string `json:"identity_pub_key"` // Ed25519 / ECDSA SPKI Base64
	ExchangePubKey string `json:"exchange_pub_key"` // X25519 / ECDH P-256 SPKI Base64
	Fingerprint    string `json:"fingerprint"`      // SHA-256 hex prefix
	CreatedAt      int64  `json:"created_at"`
}

type Invite struct {
	Code      string `json:"code"`
	CreatedBy string `json:"created_by"`
	UsedBy    string `json:"used_by,omitempty"`
	MaxUses   int    `json:"max_uses"`
	Uses      int    `json:"uses"`
	CreatedAt int64  `json:"created_at"`
}

type Channel struct {
	ID              string `json:"id"`
	Slug            string `json:"slug"`
	Topic           string `json:"topic"`
	Kind            string `json:"kind"` // "repo" or "team"
	CurrentEpoch    int64  `json:"current_epoch"`
	CipherSuite     string `json:"cipher_suite"`
	CreatedBy       string `json:"created_by"`
	CreatedAt       int64  `json:"created_at"`
	MemberCount     int    `json:"member_count,omitempty"`
	EncryptedMsgCnt int64  `json:"encrypted_msg_count,omitempty"`
}

type WrappedEpochKey struct {
	ChannelID        string `json:"channel_id"`
	Epoch            int64  `json:"epoch"`
	RecipientDevice  string `json:"recipient_device_id"`
	SenderDevice     string `json:"sender_device_id"`
	SenderExchangePK string `json:"sender_exchange_pub_key"`
	WrappedKeyB64    string `json:"wrapped_key_b64"`
	CreatedAt        int64  `json:"created_at"`
}

type EncryptedMessage struct {
	SeqID              int64  `json:"seq_id"`
	ID                 string `json:"id"`
	ChannelID          string `json:"channel_id"`
	SenderUserID       string `json:"sender_user_id"`
	SenderUsername     string `json:"sender_username"`
	SenderDisplayName  string `json:"sender_display_name"`
	SenderDeviceID     string `json:"sender_device_id"`
	Epoch              int64  `json:"epoch"`
	CipherSuite        string `json:"cipher_suite"`
	CiphertextEnvelope string `json:"ciphertext_envelope"` // Base64 AEAD envelope (text + code snippets)
	SignatureB64       string `json:"signature_b64"`       // Device signature over envelope
	HasCodeSnippet     bool   `json:"has_code_snippet"`    // Routing hint only (plaintext never exposed)
	CreatedAt          int64  `json:"created_at"`
}

type Repository struct {
	ID              string `json:"id"`
	Slug            string `json:"slug"`
	Description     string `json:"description"`
	DefaultBranch   string `json:"default_branch"`
	LinkedChannelID string `json:"linked_channel_id"`
	IsPrivate       bool   `json:"is_private"`
	CreatedBy       string `json:"created_by"`
	CreatedAt       int64  `json:"created_at"`
	UpdatedAt       int64  `json:"updated_at"`
}

type SSHKey struct {
	ID          string `json:"id"`
	UserID      string `json:"user_id"`
	Username    string `json:"username,omitempty"`
	Title       string `json:"title"`
	PublicKey   string `json:"public_key"`
	Fingerprint string `json:"fingerprint"`
	CreatedAt   int64  `json:"created_at"`
}

type EncryptedBlob struct {
	ID            string `json:"id"`
	ChannelID     string `json:"channel_id"`
	UploaderID    string `json:"uploader_id"`
	ChunkCount    int    `json:"chunk_count"`
	TotalBytes    int64  `json:"total_bytes"`
	CipherSHA256  string `json:"cipher_sha256"`
	StorageDriver string `json:"storage_driver"`
	Completed     bool   `json:"completed"`
	CreatedAt     int64  `json:"created_at"`
}

type PullRequest struct {
	ID             string `json:"id"`
	Number         int    `json:"number"`
	RepoSlug       string `json:"repo_slug"`
	Title          string `json:"title"`
	Description    string `json:"description"`
	SourceBranch   string `json:"source_branch"`
	TargetBranch   string `json:"target_branch"`
	Status         string `json:"status"` // "open", "merged", "closed"
	AuthorUserID   string `json:"author_user_id"`
	AuthorUsername string `json:"author_username,omitempty"`
	MergeSHA       string `json:"merge_sha,omitempty"`
	CreatedAt      int64  `json:"created_at"`
	UpdatedAt      int64  `json:"updated_at"`
	MergedAt       int64  `json:"merged_at,omitempty"`
}

// Snapshot holds a full database export for lossless SQLite <-> PostgreSQL switching.
type Snapshot struct {
	Version          int                `json:"version"`
	SourceDriver     string             `json:"source_driver"`
	ExportedAt       int64              `json:"exported_at"`
	Users            []User             `json:"users"`
	Devices          []Device           `json:"devices"`
	Invites          []Invite           `json:"invites"`
	Channels         []Channel          `json:"channels"`
	ChannelMembers   []ChannelMemberRow `json:"channel_members"`
	WrappedEpochKeys []WrappedEpochKey  `json:"wrapped_epoch_keys"`
	Messages         []EncryptedMessage `json:"messages"`
	Repositories     []Repository       `json:"repositories"`
	PullRequests     []PullRequest      `json:"pull_requests,omitempty"`
	SSHKeys          []SSHKey           `json:"ssh_keys"`
	EncryptedBlobs   []EncryptedBlob    `json:"encrypted_blobs"`
	CiphertextSHA256 string             `json:"ciphertext_sha256"`
}

type ChannelMemberRow struct {
	ChannelID string `json:"channel_id"`
	UserID    string `json:"user_id"`
	JoinedAt  int64  `json:"joined_at"`
}

// Store is the database-agnostic persistence contract implemented by SQLite and PostgreSQL.
type Store interface {
	DriverName() string
	Migrate(ctx context.Context) error
	Close() error

	// Users & Onboarding
	CountUsers(ctx context.Context) (int, error)
	CreateUser(ctx context.Context, u User) error
	GetUserByUsername(ctx context.Context, username string) (*User, error)
	GetUserByID(ctx context.Context, id string) (*User, error)
	ListUsers(ctx context.Context) ([]User, error)
	RevokeUser(ctx context.Context, userID string) error

	// Invites
	CreateInvite(ctx context.Context, inv Invite) error
	ConsumeInvite(ctx context.Context, code, usedByUserID string) error
	ListInvites(ctx context.Context) ([]Invite, error)

	// Devices & Public Keys
	UpsertDevice(ctx context.Context, d Device) error
	GetDevice(ctx context.Context, id string) (*Device, error)
	ListChannelDevices(ctx context.Context, channelID string) ([]Device, error)

	// Channels & Membership
	CreateChannel(ctx context.Context, ch Channel) error
	GetChannel(ctx context.Context, id string) (*Channel, error)
	GetChannelBySlug(ctx context.Context, slug string) (*Channel, error)
	ListChannelsForUser(ctx context.Context, userID string) ([]Channel, error)
	ListAllChannels(ctx context.Context) ([]Channel, error)
	AddChannelMember(ctx context.Context, channelID, userID string, joinedAt int64) error
	IsChannelMember(ctx context.Context, channelID, userID string) (bool, error)
	UpdateChannelEpoch(ctx context.Context, channelID string, nextEpoch int64) error

	// Wrapped E2EE Channel Epoch Keys
	SaveWrappedEpochKeys(ctx context.Context, keys []WrappedEpochKey) error
	GetWrappedEpochKeysForDevice(ctx context.Context, channelID, deviceID string) ([]WrappedEpochKey, error)

	// Zero-Knowledge Encrypted Messages
	AppendEncryptedMessage(ctx context.Context, msg EncryptedMessage) (*EncryptedMessage, error)
	ListEncryptedMessages(ctx context.Context, channelID string, sinceSeq int64, limit int) ([]EncryptedMessage, error)
	CountAllMessages(ctx context.Context) (int64, error)

	// Git Repositories, Pull Requests & SSH Keys (Phase 2+)
	CreateRepository(ctx context.Context, repo Repository) error
	GetRepositoryBySlug(ctx context.Context, slug string) (*Repository, error)
	ListRepositories(ctx context.Context) ([]Repository, error)
	TouchRepositoryUpdated(ctx context.Context, slug string, updatedAt int64) error

	CreatePullRequest(ctx context.Context, pr PullRequest) (*PullRequest, error)
	ListPullRequests(ctx context.Context, repoSlug string) ([]PullRequest, error)
	GetPullRequest(ctx context.Context, repoSlug, id string) (*PullRequest, error)
	UpdatePullRequestStatus(ctx context.Context, id, status, mergeSHA string, updatedAt, mergedAt int64) error

	CreateSSHKey(ctx context.Context, key SSHKey) error
	ListSSHKeysByUser(ctx context.Context, userID string) ([]SSHKey, error)
	GetSSHKeyByFingerprint(ctx context.Context, fingerprint string) (*SSHKey, error)
	DeleteSSHKey(ctx context.Context, id, userID string) error

	// Encrypted Media Blobs (Phase 3)
	CreateBlob(ctx context.Context, b EncryptedBlob) error
	GetBlob(ctx context.Context, id string) (*EncryptedBlob, error)
	CompleteBlob(ctx context.Context, id string, chunkCount int, totalBytes int64, cipherSHA256 string) error

	// Engine Switcher (SQLite <-> PostgreSQL)
	ExportSnapshot(ctx context.Context) (*Snapshot, error)
	ImportSnapshot(ctx context.Context, snap *Snapshot) error
}
