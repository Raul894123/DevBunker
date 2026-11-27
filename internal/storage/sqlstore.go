package storage

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
	_ "modernc.org/sqlite"
)

type SQLStore struct {
	db      *sql.DB
	dialect string // "sqlite" or "postgres"
}

// Open initializes either pure-Go SQLite (WAL mode) or PostgreSQL connection pool.
func Open(driver, sqlitePath, postgresDSN string, maxOpenConns int) (*SQLStore, error) {
	driver = strings.ToLower(strings.TrimSpace(driver))
	switch driver {
	case "sqlite":
		if sqlitePath != ":memory:" {
			if err := os.MkdirAll(filepath.Dir(sqlitePath), 0o755); err != nil {
				return nil, fmt.Errorf("create sqlite directory: %w", err)
			}
		}
		dsn := sqlitePath
		if !strings.Contains(dsn, "?") && dsn != ":memory:" {
			dsn += "?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)"
		}
		db, err := sql.Open("sqlite", dsn)
		if err != nil {
			return nil, fmt.Errorf("open sqlite: %w", err)
		}
		db.SetMaxOpenConns(1)
		if _, err := db.Exec(`PRAGMA foreign_keys = ON;`); err != nil {
			_ = db.Close()
			return nil, fmt.Errorf("enable sqlite foreign keys: %w", err)
		}
		return &SQLStore{db: db, dialect: "sqlite"}, nil

	case "postgres", "postgresql":
		db, err := sql.Open("pgx", postgresDSN)
		if err != nil {
			return nil, fmt.Errorf("open postgres: %w", err)
		}
		if maxOpenConns <= 0 {
			maxOpenConns = 25
		}
		db.SetMaxOpenConns(maxOpenConns)
		db.SetMaxIdleConns(maxOpenConns / 2)
		db.SetConnMaxLifetime(30 * time.Minute)
		return &SQLStore{db: db, dialect: "postgres"}, nil

	default:
		return nil, fmt.Errorf("unsupported storage driver: %q", driver)
	}
}

// OpenDSN parses a switching URI such as "sqlite://./data/devbunker.db" or "postgres://..."
func OpenDSN(uri string) (*SQLStore, error) {
	if strings.HasPrefix(uri, "sqlite://") {
		path := strings.TrimPrefix(uri, "sqlite://")
		return Open("sqlite", path, "", 1)
	}
	if strings.HasPrefix(uri, "postgres://") || strings.HasPrefix(uri, "postgresql://") {
		return Open("postgres", "", uri, 25)
	}
	return nil, fmt.Errorf("unsupported database URI %q (expected sqlite://... or postgres://...)", uri)
}

func (s *SQLStore) DriverName() string { return s.dialect }
func (s *SQLStore) Close() error       { return s.db.Close() }

func (s *SQLStore) rebind(q string) string {
	if s.dialect != "postgres" {
		return q
	}
	var b strings.Builder
	b.Grow(len(q) + 16)
	idx := 1
	for i := 0; i < len(q); i++ {
		if q[i] == '?' {
			b.WriteByte('$')
			b.WriteString(strconv.Itoa(idx))
			idx++
		} else {
			b.WriteByte(q[i])
		}
	}
	return b.String()
}

func (s *SQLStore) Migrate(ctx context.Context) error {
	seqDef := "INTEGER PRIMARY KEY AUTOINCREMENT"
	if s.dialect == "postgres" {
		seqDef = "BIGSERIAL PRIMARY KEY"
	}

	stmts := []string{
		`CREATE TABLE IF NOT EXISTS users (
			id TEXT PRIMARY KEY,
			username TEXT NOT NULL UNIQUE,
			display_name TEXT NOT NULL,
			password_hash TEXT NOT NULL,
			role TEXT NOT NULL,
			created_at BIGINT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS devices (
			id TEXT PRIMARY KEY,
			user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			label TEXT NOT NULL,
			identity_pub_key TEXT NOT NULL,
			exchange_pub_key TEXT NOT NULL,
			fingerprint TEXT NOT NULL,
			created_at BIGINT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS invites (
			code TEXT PRIMARY KEY,
			created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			used_by TEXT NOT NULL DEFAULT '',
			max_uses INT NOT NULL DEFAULT 1,
			uses INT NOT NULL DEFAULT 0,
			created_at BIGINT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS channels (
			id TEXT PRIMARY KEY,
			slug TEXT NOT NULL UNIQUE,
			topic TEXT NOT NULL DEFAULT '',
			kind TEXT NOT NULL DEFAULT 'team',
			current_epoch BIGINT NOT NULL DEFAULT 1,
			cipher_suite TEXT NOT NULL,
			created_by TEXT NOT NULL REFERENCES users(id),
			created_at BIGINT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS channel_members (
			channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
			user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			joined_at BIGINT NOT NULL,
			PRIMARY KEY (channel_id, user_id)
		);`,
		`CREATE TABLE IF NOT EXISTS wrapped_epoch_keys (
			channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
			epoch BIGINT NOT NULL,
			recipient_device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
			sender_device_id TEXT NOT NULL,
			sender_exchange_pub_key TEXT NOT NULL,
			wrapped_key_b64 TEXT NOT NULL,
			created_at BIGINT NOT NULL,
			PRIMARY KEY (channel_id, epoch, recipient_device_id)
		);`,
		fmt.Sprintf(`CREATE TABLE IF NOT EXISTS encrypted_messages (
			seq_id %s,
			id TEXT NOT NULL UNIQUE,
			channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
			sender_user_id TEXT NOT NULL REFERENCES users(id),
			sender_device_id TEXT NOT NULL REFERENCES devices(id),
			epoch BIGINT NOT NULL,
			cipher_suite TEXT NOT NULL,
			ciphertext_envelope TEXT NOT NULL,
			signature_b64 TEXT NOT NULL,
			has_code_snippet INT NOT NULL DEFAULT 0,
			created_at BIGINT NOT NULL
		);`, seqDef),
		`CREATE INDEX IF NOT EXISTS idx_messages_channel_seq ON encrypted_messages(channel_id, seq_id);`,
		`CREATE TABLE IF NOT EXISTS repositories (
			id TEXT PRIMARY KEY,
			slug TEXT NOT NULL UNIQUE,
			description TEXT NOT NULL DEFAULT '',
			default_branch TEXT NOT NULL DEFAULT 'main',
			linked_channel_id TEXT NOT NULL DEFAULT '',
			is_private INT NOT NULL DEFAULT 1,
			created_by TEXT NOT NULL REFERENCES users(id),
			created_at BIGINT NOT NULL,
			updated_at BIGINT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS pull_requests (
			id TEXT PRIMARY KEY,
			number INT NOT NULL,
			repo_slug TEXT NOT NULL REFERENCES repositories(slug) ON DELETE CASCADE,
			title TEXT NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			source_branch TEXT NOT NULL,
			target_branch TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'open',
			author_user_id TEXT NOT NULL REFERENCES users(id),
			merge_sha TEXT NOT NULL DEFAULT '',
			created_at BIGINT NOT NULL,
			updated_at BIGINT NOT NULL,
			merged_at BIGINT NOT NULL DEFAULT 0,
			UNIQUE(repo_slug, number)
		);`,
		`CREATE TABLE IF NOT EXISTS ssh_keys (
			id TEXT PRIMARY KEY,
			user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			title TEXT NOT NULL,
			public_key TEXT NOT NULL,
			fingerprint TEXT NOT NULL UNIQUE,
			created_at BIGINT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS encrypted_blobs (
			id TEXT PRIMARY KEY,
			channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
			uploader_id TEXT NOT NULL REFERENCES users(id),
			chunk_count INT NOT NULL DEFAULT 0,
			total_bytes BIGINT NOT NULL DEFAULT 0,
			cipher_sha256 TEXT NOT NULL DEFAULT '',
			storage_driver TEXT NOT NULL DEFAULT 'local',
			completed INT NOT NULL DEFAULT 0,
			created_at BIGINT NOT NULL
		);`,
	}

	for _, stmt := range stmts {
		if _, err := s.db.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("migrate (%s): %w", s.dialect, err)
		}
	}
	return nil
}

func (s *SQLStore) CountUsers(ctx context.Context) (int, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&n)
	return n, err
}

func (s *SQLStore) CreateUser(ctx context.Context, u User) error {
	q := s.rebind(`INSERT INTO users (id, username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
	_, err := s.db.ExecContext(ctx, q, u.ID, strings.ToLower(u.Username), u.DisplayName, u.PasswordHash, u.Role, u.CreatedAt)
	if err != nil {
		if isUniqueErr(err) {
			return ErrAlreadyExists
		}
		return err
	}
	return nil
}

func (s *SQLStore) GetUserByUsername(ctx context.Context, username string) (*User, error) {
	q := s.rebind(`SELECT id, username, display_name, password_hash, role, created_at FROM users WHERE username = ?`)
	var u User
	err := s.db.QueryRowContext(ctx, q, strings.ToLower(strings.TrimSpace(username))).Scan(
		&u.ID, &u.Username, &u.DisplayName, &u.PasswordHash, &u.Role, &u.CreatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &u, err
}

func (s *SQLStore) GetUserByID(ctx context.Context, id string) (*User, error) {
	q := s.rebind(`SELECT id, username, display_name, password_hash, role, created_at FROM users WHERE id = ?`)
	var u User
	err := s.db.QueryRowContext(ctx, q, id).Scan(
		&u.ID, &u.Username, &u.DisplayName, &u.PasswordHash, &u.Role, &u.CreatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &u, err
}

func (s *SQLStore) ListUsers(ctx context.Context) ([]User, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, username, display_name, role, created_at FROM users ORDER BY created_at ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []User
	for rows.Next() {
		var u User
		if err := rows.Scan(&u.ID, &u.Username, &u.DisplayName, &u.Role, &u.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// RevokeUser transitions a non-owner account to "revoked" and strips active channel/SSH/epoch access
// while preserving historical foreign keys for past encrypted messages and device signatures.
func (s *SQLStore) RevokeUser(ctx context.Context, userID string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var role string
	qSel := s.rebind(`SELECT role FROM users WHERE id = ?`)
	if err := tx.QueryRowContext(ctx, qSel, userID).Scan(&role); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if role == "owner" {
		return errors.New("cannot revoke owner account")
	}

	if _, err := tx.ExecContext(ctx, s.rebind(`UPDATE users SET role = 'revoked' WHERE id = ?`), userID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, s.rebind(`DELETE FROM channel_members WHERE user_id = ?`), userID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, s.rebind(`DELETE FROM ssh_keys WHERE user_id = ?`), userID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, s.rebind(`DELETE FROM wrapped_epoch_keys WHERE recipient_device_id IN (SELECT id FROM devices WHERE user_id = ?)`), userID); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *SQLStore) CreateInvite(ctx context.Context, inv Invite) error {
	if inv.MaxUses <= 0 {
		inv.MaxUses = 10
	}
	q := s.rebind(`INSERT INTO invites (code, created_by, used_by, max_uses, uses, created_at) VALUES (?, ?, '', ?, 0, ?)`)
	_, err := s.db.ExecContext(ctx, q, inv.Code, inv.CreatedBy, inv.MaxUses, inv.CreatedAt)
	return err
}

func (s *SQLStore) ConsumeInvite(ctx context.Context, code, usedByUserID string) error {
	q := s.rebind(`UPDATE invites SET uses = uses + 1, used_by = ? WHERE code = ? AND uses < max_uses`)
	res, err := s.db.ExecContext(ctx, q, usedByUserID, strings.TrimSpace(code))
	if err != nil {
		return err
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if affected == 0 {
		return ErrInvalidInvite
	}
	return nil
}

func (s *SQLStore) ListInvites(ctx context.Context) ([]Invite, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT code, created_by, used_by, max_uses, uses, created_at FROM invites ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []Invite
	for rows.Next() {
		var inv Invite
		if err := rows.Scan(&inv.Code, &inv.CreatedBy, &inv.UsedBy, &inv.MaxUses, &inv.Uses, &inv.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, inv)
	}
	return out, rows.Err()
}

func (s *SQLStore) UpsertDevice(ctx context.Context, d Device) error {
	q := s.rebind(`INSERT INTO devices (id, user_id, label, identity_pub_key, exchange_pub_key, fingerprint, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (id) DO UPDATE SET
			label = EXCLUDED.label,
			identity_pub_key = EXCLUDED.identity_pub_key,
			exchange_pub_key = EXCLUDED.exchange_pub_key,
			fingerprint = EXCLUDED.fingerprint`)
	_, err := s.db.ExecContext(ctx, q, d.ID, d.UserID, d.Label, d.IdentityPubKey, d.ExchangePubKey, d.Fingerprint, d.CreatedAt)
	return err
}

func (s *SQLStore) GetDevice(ctx context.Context, id string) (*Device, error) {
	q := s.rebind(`SELECT d.id, d.user_id, u.username, u.display_name, d.label, d.identity_pub_key, d.exchange_pub_key, d.fingerprint, d.created_at
		FROM devices d JOIN users u ON u.id = d.user_id WHERE d.id = ?`)
	var d Device
	err := s.db.QueryRowContext(ctx, q, id).Scan(
		&d.ID, &d.UserID, &d.Username, &d.DisplayName, &d.Label, &d.IdentityPubKey, &d.ExchangePubKey, &d.Fingerprint, &d.CreatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &d, err
}

func (s *SQLStore) ListChannelDevices(ctx context.Context, channelID string) ([]Device, error) {
	q := s.rebind(`SELECT d.id, d.user_id, u.username, u.display_name, d.label, d.identity_pub_key, d.exchange_pub_key, d.fingerprint, d.created_at
		FROM devices d
		JOIN channel_members cm ON cm.user_id = d.user_id
		JOIN users u ON u.id = d.user_id
		WHERE cm.channel_id = ?
		ORDER BY d.created_at ASC`)
	rows, err := s.db.QueryContext(ctx, q, channelID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []Device
	for rows.Next() {
		var d Device
		if err := rows.Scan(&d.ID, &d.UserID, &d.Username, &d.DisplayName, &d.Label, &d.IdentityPubKey, &d.ExchangePubKey, &d.Fingerprint, &d.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *SQLStore) CreateChannel(ctx context.Context, ch Channel) error {
	if ch.CurrentEpoch <= 0 {
		ch.CurrentEpoch = 1
	}
	q := s.rebind(`INSERT INTO channels (id, slug, topic, kind, current_epoch, cipher_suite, created_by, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
	_, err := s.db.ExecContext(ctx, q, ch.ID, strings.ToLower(ch.Slug), ch.Topic, ch.Kind, ch.CurrentEpoch, ch.CipherSuite, ch.CreatedBy, ch.CreatedAt)
	if err != nil {
		if isUniqueErr(err) {
			return ErrAlreadyExists
		}
		return err
	}
	return nil
}

func (s *SQLStore) GetChannel(ctx context.Context, id string) (*Channel, error) {
	q := s.rebind(`SELECT id, slug, topic, kind, current_epoch, cipher_suite, created_by, created_at FROM channels WHERE id = ?`)
	var ch Channel
	err := s.db.QueryRowContext(ctx, q, id).Scan(
		&ch.ID, &ch.Slug, &ch.Topic, &ch.Kind, &ch.CurrentEpoch, &ch.CipherSuite, &ch.CreatedBy, &ch.CreatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &ch, err
}

func (s *SQLStore) GetChannelBySlug(ctx context.Context, slug string) (*Channel, error) {
	q := s.rebind(`SELECT id, slug, topic, kind, current_epoch, cipher_suite, created_by, created_at FROM channels WHERE slug = ?`)
	var ch Channel
	err := s.db.QueryRowContext(ctx, q, strings.ToLower(slug)).Scan(
		&ch.ID, &ch.Slug, &ch.Topic, &ch.Kind, &ch.CurrentEpoch, &ch.CipherSuite, &ch.CreatedBy, &ch.CreatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &ch, err
}

func (s *SQLStore) ListChannelsForUser(ctx context.Context, userID string) ([]Channel, error) {
	q := s.rebind(`SELECT c.id, c.slug, c.topic, c.kind, c.current_epoch, c.cipher_suite, c.created_by, c.created_at,
		(SELECT COUNT(*) FROM channel_members m WHERE m.channel_id = c.id) AS member_count,
		(SELECT COUNT(*) FROM encrypted_messages em WHERE em.channel_id = c.id) AS msg_count
		FROM channels c
		JOIN channel_members cm ON cm.channel_id = c.id
		WHERE cm.user_id = ?
		ORDER BY c.created_at ASC`)
	rows, err := s.db.QueryContext(ctx, q, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []Channel
	for rows.Next() {
		var ch Channel
		if err := rows.Scan(&ch.ID, &ch.Slug, &ch.Topic, &ch.Kind, &ch.CurrentEpoch, &ch.CipherSuite, &ch.CreatedBy, &ch.CreatedAt, &ch.MemberCount, &ch.EncryptedMsgCnt); err != nil {
			return nil, err
		}
		out = append(out, ch)
	}
	return out, rows.Err()
}

func (s *SQLStore) ListAllChannels(ctx context.Context) ([]Channel, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, slug, topic, kind, current_epoch, cipher_suite, created_by, created_at FROM channels ORDER BY created_at ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []Channel
	for rows.Next() {
		var ch Channel
		if err := rows.Scan(&ch.ID, &ch.Slug, &ch.Topic, &ch.Kind, &ch.CurrentEpoch, &ch.CipherSuite, &ch.CreatedBy, &ch.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, ch)
	}
	return out, rows.Err()
}

func (s *SQLStore) AddChannelMember(ctx context.Context, channelID, userID string, joinedAt int64) error {
	q := s.rebind(`INSERT INTO channel_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)
		ON CONFLICT (channel_id, user_id) DO NOTHING`)
	_, err := s.db.ExecContext(ctx, q, channelID, userID, joinedAt)
	return err
}

func (s *SQLStore) IsChannelMember(ctx context.Context, channelID, userID string) (bool, error) {
	q := s.rebind(`SELECT COUNT(*) FROM channel_members WHERE channel_id = ? AND user_id = ?`)
	var cnt int
	if err := s.db.QueryRowContext(ctx, q, channelID, userID).Scan(&cnt); err != nil {
		return false, err
	}
	return cnt > 0, nil
}

func (s *SQLStore) UpdateChannelEpoch(ctx context.Context, channelID string, nextEpoch int64) error {
	q := s.rebind(`UPDATE channels SET current_epoch = ? WHERE id = ? AND current_epoch < ?`)
	res, err := s.db.ExecContext(ctx, q, nextEpoch, channelID, nextEpoch)
	if err != nil {
		return err
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if affected == 0 {
		return errors.New("stale epoch or channel not found")
	}
	return nil
}

func (s *SQLStore) SaveWrappedEpochKeys(ctx context.Context, keys []WrappedEpochKey) error {
	if len(keys) == 0 {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	q := s.rebind(`INSERT INTO wrapped_epoch_keys
		(channel_id, epoch, recipient_device_id, sender_device_id, sender_exchange_pub_key, wrapped_key_b64, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (channel_id, epoch, recipient_device_id) DO UPDATE SET
			sender_device_id = EXCLUDED.sender_device_id,
			sender_exchange_pub_key = EXCLUDED.sender_exchange_pub_key,
			wrapped_key_b64 = EXCLUDED.wrapped_key_b64`)

	for _, k := range keys {
		if _, err := tx.ExecContext(ctx, q,
			k.ChannelID, k.Epoch, k.RecipientDevice, k.SenderDevice, k.SenderExchangePK, k.WrappedKeyB64, k.CreatedAt,
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *SQLStore) GetWrappedEpochKeysForDevice(ctx context.Context, channelID, deviceID string) ([]WrappedEpochKey, error) {
	q := s.rebind(`SELECT channel_id, epoch, recipient_device_id, sender_device_id, sender_exchange_pub_key, wrapped_key_b64, created_at
		FROM wrapped_epoch_keys
		WHERE channel_id = ? AND recipient_device_id = ?
		ORDER BY epoch ASC`)
	rows, err := s.db.QueryContext(ctx, q, channelID, deviceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []WrappedEpochKey
	for rows.Next() {
		var k WrappedEpochKey
		if err := rows.Scan(&k.ChannelID, &k.Epoch, &k.RecipientDevice, &k.SenderDevice, &k.SenderExchangePK, &k.WrappedKeyB64, &k.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

func (s *SQLStore) AppendEncryptedMessage(ctx context.Context, msg EncryptedMessage) (*EncryptedMessage, error) {
	hasCode := 0
	if msg.HasCodeSnippet {
		hasCode = 1
	}

	if s.dialect == "postgres" {
		q := s.rebind(`INSERT INTO encrypted_messages
			(id, channel_id, sender_user_id, sender_device_id, epoch, cipher_suite, ciphertext_envelope, signature_b64, has_code_snippet, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq_id`)
		if err := s.db.QueryRowContext(ctx, q,
			msg.ID, msg.ChannelID, msg.SenderUserID, msg.SenderDeviceID, msg.Epoch,
			msg.CipherSuite, msg.CiphertextEnvelope, msg.SignatureB64, hasCode, msg.CreatedAt,
		).Scan(&msg.SeqID); err != nil {
			return nil, err
		}
	} else {
		q := `INSERT INTO encrypted_messages
			(id, channel_id, sender_user_id, sender_device_id, epoch, cipher_suite, ciphertext_envelope, signature_b64, has_code_snippet, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		res, err := s.db.ExecContext(ctx, q,
			msg.ID, msg.ChannelID, msg.SenderUserID, msg.SenderDeviceID, msg.Epoch,
			msg.CipherSuite, msg.CiphertextEnvelope, msg.SignatureB64, hasCode, msg.CreatedAt,
		)
		if err != nil {
			return nil, err
		}
		seq, err := res.LastInsertId()
		if err != nil {
			return nil, err
		}
		msg.SeqID = seq
	}

	u, err := s.GetUserByID(ctx, msg.SenderUserID)
	if err == nil {
		msg.SenderUsername = u.Username
		msg.SenderDisplayName = u.DisplayName
	}
	return &msg, nil
}

func (s *SQLStore) ListEncryptedMessages(ctx context.Context, channelID string, sinceSeq int64, limit int) ([]EncryptedMessage, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	q := s.rebind(`SELECT m.seq_id, m.id, m.channel_id, m.sender_user_id, u.username, u.display_name, m.sender_device_id,
		m.epoch, m.cipher_suite, m.ciphertext_envelope, m.signature_b64, m.has_code_snippet, m.created_at
		FROM encrypted_messages m
		JOIN users u ON u.id = m.sender_user_id
		WHERE m.channel_id = ? AND m.seq_id > ?
		ORDER BY m.seq_id ASC
		LIMIT ?`)
	rows, err := s.db.QueryContext(ctx, q, channelID, sinceSeq, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []EncryptedMessage
	for rows.Next() {
		var m EncryptedMessage
		var hasCode int
		if err := rows.Scan(
			&m.SeqID, &m.ID, &m.ChannelID, &m.SenderUserID, &m.SenderUsername, &m.SenderDisplayName, &m.SenderDeviceID,
			&m.Epoch, &m.CipherSuite, &m.CiphertextEnvelope, &m.SignatureB64, &hasCode, &m.CreatedAt,
		); err != nil {
			return nil, err
		}
		m.HasCodeSnippet = hasCode == 1
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *SQLStore) CountAllMessages(ctx context.Context) (int64, error) {
	var cnt int64
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM encrypted_messages`).Scan(&cnt)
	return cnt, err
}

// --- Phase 2: Repositories & SSH Keys ---

func (s *SQLStore) CreateRepository(ctx context.Context, repo Repository) error {
	if repo.DefaultBranch == "" {
		repo.DefaultBranch = "main"
	}
	priv := 0
	if repo.IsPrivate {
		priv = 1
	}
	q := s.rebind(`INSERT INTO repositories (id, slug, description, default_branch, linked_channel_id, is_private, created_by, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	_, err := s.db.ExecContext(ctx, q,
		repo.ID, strings.ToLower(repo.Slug), repo.Description, repo.DefaultBranch,
		repo.LinkedChannelID, priv, repo.CreatedBy, repo.CreatedAt, repo.UpdatedAt,
	)
	if err != nil {
		if isUniqueErr(err) {
			return ErrAlreadyExists
		}
		return err
	}
	return nil
}

func (s *SQLStore) GetRepositoryBySlug(ctx context.Context, slug string) (*Repository, error) {
	q := s.rebind(`SELECT id, slug, description, default_branch, linked_channel_id, is_private, created_by, created_at, updated_at
		FROM repositories WHERE slug = ?`)
	var r Repository
	var priv int
	err := s.db.QueryRowContext(ctx, q, strings.ToLower(strings.TrimSpace(slug))).Scan(
		&r.ID, &r.Slug, &r.Description, &r.DefaultBranch, &r.LinkedChannelID, &priv, &r.CreatedBy, &r.CreatedAt, &r.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	r.IsPrivate = priv == 1
	return &r, nil
}

func (s *SQLStore) ListRepositories(ctx context.Context) ([]Repository, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, slug, description, default_branch, linked_channel_id, is_private, created_by, created_at, updated_at FROM repositories ORDER BY updated_at DESC, created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []Repository
	for rows.Next() {
		var r Repository
		var priv int
		if err := rows.Scan(&r.ID, &r.Slug, &r.Description, &r.DefaultBranch, &r.LinkedChannelID, &priv, &r.CreatedBy, &r.CreatedAt, &r.UpdatedAt); err != nil {
			return nil, err
		}
		r.IsPrivate = priv == 1
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *SQLStore) TouchRepositoryUpdated(ctx context.Context, slug string, updatedAt int64) error {
	q := s.rebind(`UPDATE repositories SET updated_at = ? WHERE slug = ?`)
	_, err := s.db.ExecContext(ctx, q, updatedAt, strings.ToLower(slug))
	return err
}

func (s *SQLStore) CreatePullRequest(ctx context.Context, pr PullRequest) (*PullRequest, error) {
	pr.RepoSlug = strings.ToLower(strings.TrimSpace(pr.RepoSlug))
	if pr.Status == "" {
		pr.Status = "open"
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	var nextNum int
	qMax := s.rebind(`SELECT COALESCE(MAX(number), 0) + 1 FROM pull_requests WHERE repo_slug = ?`)
	if err := tx.QueryRowContext(ctx, qMax, pr.RepoSlug).Scan(&nextNum); err != nil {
		return nil, err
	}
	pr.Number = nextNum

	qIns := s.rebind(`INSERT INTO pull_requests
		(id, number, repo_slug, title, description, source_branch, target_branch, status, author_user_id, merge_sha, created_at, updated_at, merged_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if _, err := tx.ExecContext(ctx, qIns,
		pr.ID, pr.Number, pr.RepoSlug, pr.Title, pr.Description, pr.SourceBranch, pr.TargetBranch,
		pr.Status, pr.AuthorUserID, pr.MergeSHA, pr.CreatedAt, pr.UpdatedAt, pr.MergedAt,
	); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}

	if u, err := s.GetUserByID(ctx, pr.AuthorUserID); err == nil {
		pr.AuthorUsername = u.Username
	}
	return &pr, nil
}

func (s *SQLStore) ListPullRequests(ctx context.Context, repoSlug string) ([]PullRequest, error) {
	q := s.rebind(`SELECT pr.id, pr.number, pr.repo_slug, pr.title, pr.description, pr.source_branch, pr.target_branch,
		pr.status, pr.author_user_id, u.username, pr.merge_sha, pr.created_at, pr.updated_at, pr.merged_at
		FROM pull_requests pr
		JOIN users u ON u.id = pr.author_user_id
		WHERE pr.repo_slug = ?
		ORDER BY pr.number DESC`)
	rows, err := s.db.QueryContext(ctx, q, strings.ToLower(strings.TrimSpace(repoSlug)))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []PullRequest
	for rows.Next() {
		var pr PullRequest
		if err := rows.Scan(
			&pr.ID, &pr.Number, &pr.RepoSlug, &pr.Title, &pr.Description, &pr.SourceBranch, &pr.TargetBranch,
			&pr.Status, &pr.AuthorUserID, &pr.AuthorUsername, &pr.MergeSHA, &pr.CreatedAt, &pr.UpdatedAt, &pr.MergedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, pr)
	}
	return out, rows.Err()
}

func (s *SQLStore) GetPullRequest(ctx context.Context, repoSlug, id string) (*PullRequest, error) {
	q := s.rebind(`SELECT pr.id, pr.number, pr.repo_slug, pr.title, pr.description, pr.source_branch, pr.target_branch,
		pr.status, pr.author_user_id, u.username, pr.merge_sha, pr.created_at, pr.updated_at, pr.merged_at
		FROM pull_requests pr
		JOIN users u ON u.id = pr.author_user_id
		WHERE pr.repo_slug = ? AND pr.id = ?`)
	var pr PullRequest
	err := s.db.QueryRowContext(ctx, q, strings.ToLower(strings.TrimSpace(repoSlug)), id).Scan(
		&pr.ID, &pr.Number, &pr.RepoSlug, &pr.Title, &pr.Description, &pr.SourceBranch, &pr.TargetBranch,
		&pr.Status, &pr.AuthorUserID, &pr.AuthorUsername, &pr.MergeSHA, &pr.CreatedAt, &pr.UpdatedAt, &pr.MergedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &pr, err
}

func (s *SQLStore) UpdatePullRequestStatus(ctx context.Context, id, status, mergeSHA string, updatedAt, mergedAt int64) error {
	q := s.rebind(`UPDATE pull_requests SET status = ?, merge_sha = ?, updated_at = ?, merged_at = ? WHERE id = ?`)
	res, err := s.db.ExecContext(ctx, q, status, mergeSHA, updatedAt, mergedAt, id)
	if err != nil {
		return err
	}
	affected, err := res.RowsAffected()
	if err == nil && affected == 0 {
		return ErrNotFound
	}
	return err
}

func (s *SQLStore) CreateSSHKey(ctx context.Context, key SSHKey) error {
	q := s.rebind(`INSERT INTO ssh_keys (id, user_id, title, public_key, fingerprint, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
	_, err := s.db.ExecContext(ctx, q, key.ID, key.UserID, key.Title, key.PublicKey, key.Fingerprint, key.CreatedAt)
	if err != nil {
		if isUniqueErr(err) {
			return ErrAlreadyExists
		}
		return err
	}
	return nil
}

func (s *SQLStore) ListSSHKeysByUser(ctx context.Context, userID string) ([]SSHKey, error) {
	q := s.rebind(`SELECT id, user_id, title, public_key, fingerprint, created_at FROM ssh_keys WHERE user_id = ? ORDER BY created_at DESC`)
	rows, err := s.db.QueryContext(ctx, q, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []SSHKey
	for rows.Next() {
		var k SSHKey
		if err := rows.Scan(&k.ID, &k.UserID, &k.Title, &k.PublicKey, &k.Fingerprint, &k.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

func (s *SQLStore) GetSSHKeyByFingerprint(ctx context.Context, fingerprint string) (*SSHKey, error) {
	q := s.rebind(`SELECT k.id, k.user_id, u.username, k.title, k.public_key, k.fingerprint, k.created_at
		FROM ssh_keys k JOIN users u ON u.id = k.user_id WHERE k.fingerprint = ?`)
	var k SSHKey
	err := s.db.QueryRowContext(ctx, q, fingerprint).Scan(
		&k.ID, &k.UserID, &k.Username, &k.Title, &k.PublicKey, &k.Fingerprint, &k.CreatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &k, err
}

func (s *SQLStore) DeleteSSHKey(ctx context.Context, id, userID string) error {
	q := s.rebind(`DELETE FROM ssh_keys WHERE id = ? AND user_id = ?`)
	_, err := s.db.ExecContext(ctx, q, id, userID)
	return err
}

// --- Phase 3: Encrypted Media Blobs ---

func (s *SQLStore) CreateBlob(ctx context.Context, b EncryptedBlob) error {
	comp := 0
	if b.Completed {
		comp = 1
	}
	q := s.rebind(`INSERT INTO encrypted_blobs (id, channel_id, uploader_id, chunk_count, total_bytes, cipher_sha256, storage_driver, completed, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	_, err := s.db.ExecContext(ctx, q, b.ID, b.ChannelID, b.UploaderID, b.ChunkCount, b.TotalBytes, b.CipherSHA256, b.StorageDriver, comp, b.CreatedAt)
	return err
}

func (s *SQLStore) GetBlob(ctx context.Context, id string) (*EncryptedBlob, error) {
	q := s.rebind(`SELECT id, channel_id, uploader_id, chunk_count, total_bytes, cipher_sha256, storage_driver, completed, created_at
		FROM encrypted_blobs WHERE id = ?`)
	var b EncryptedBlob
	var comp int
	err := s.db.QueryRowContext(ctx, q, id).Scan(
		&b.ID, &b.ChannelID, &b.UploaderID, &b.ChunkCount, &b.TotalBytes, &b.CipherSHA256, &b.StorageDriver, &comp, &b.CreatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	b.Completed = comp == 1
	return &b, nil
}

func (s *SQLStore) CompleteBlob(ctx context.Context, id string, chunkCount int, totalBytes int64, cipherSHA256 string) error {
	q := s.rebind(`UPDATE encrypted_blobs SET chunk_count = ?, total_bytes = ?, cipher_sha256 = ?, completed = 1 WHERE id = ?`)
	res, err := s.db.ExecContext(ctx, q, chunkCount, totalBytes, cipherSHA256, id)
	if err != nil {
		return err
	}
	affected, err := res.RowsAffected()
	if err == nil && affected == 0 {
		return ErrNotFound
	}
	return err
}

// ExportSnapshot dumps the entire store with a cryptographic SHA-256 integrity digest over all ciphertexts.
func (s *SQLStore) ExportSnapshot(ctx context.Context) (*Snapshot, error) {
	snap := &Snapshot{
		Version:      4,
		SourceDriver: s.dialect,
		ExportedAt:   time.Now().UnixMilli(),
	}

	uRows, err := s.db.QueryContext(ctx, `SELECT id, username, display_name, password_hash, role, created_at FROM users ORDER BY created_at ASC`)
	if err != nil {
		return nil, err
	}
	defer uRows.Close()
	for uRows.Next() {
		var u User
		if err := uRows.Scan(&u.ID, &u.Username, &u.DisplayName, &u.PasswordHash, &u.Role, &u.CreatedAt); err != nil {
			return nil, err
		}
		snap.Users = append(snap.Users, u)
	}

	dRows, err := s.db.QueryContext(ctx, `SELECT id, user_id, label, identity_pub_key, exchange_pub_key, fingerprint, created_at FROM devices ORDER BY created_at ASC`)
	if err != nil {
		return nil, err
	}
	defer dRows.Close()
	for dRows.Next() {
		var d Device
		if err := dRows.Scan(&d.ID, &d.UserID, &d.Label, &d.IdentityPubKey, &d.ExchangePubKey, &d.Fingerprint, &d.CreatedAt); err != nil {
			return nil, err
		}
		snap.Devices = append(snap.Devices, d)
	}

	invList, err := s.ListInvites(ctx)
	if err != nil {
		return nil, err
	}
	snap.Invites = invList

	chList, err := s.ListAllChannels(ctx)
	if err != nil {
		return nil, err
	}
	snap.Channels = chList

	cmRows, err := s.db.QueryContext(ctx, `SELECT channel_id, user_id, joined_at FROM channel_members ORDER BY joined_at ASC`)
	if err != nil {
		return nil, err
	}
	defer cmRows.Close()
	for cmRows.Next() {
		var cm ChannelMemberRow
		if err := cmRows.Scan(&cm.ChannelID, &cm.UserID, &cm.JoinedAt); err != nil {
			return nil, err
		}
		snap.ChannelMembers = append(snap.ChannelMembers, cm)
	}

	wkRows, err := s.db.QueryContext(ctx, `SELECT channel_id, epoch, recipient_device_id, sender_device_id, sender_exchange_pub_key, wrapped_key_b64, created_at FROM wrapped_epoch_keys ORDER BY created_at ASC`)
	if err != nil {
		return nil, err
	}
	defer wkRows.Close()
	for wkRows.Next() {
		var k WrappedEpochKey
		if err := wkRows.Scan(&k.ChannelID, &k.Epoch, &k.RecipientDevice, &k.SenderDevice, &k.SenderExchangePK, &k.WrappedKeyB64, &k.CreatedAt); err != nil {
			return nil, err
		}
		snap.WrappedEpochKeys = append(snap.WrappedEpochKeys, k)
	}

	repos, err := s.ListRepositories(ctx)
	if err != nil {
		return nil, err
	}
	snap.Repositories = repos

	prRows, err := s.db.QueryContext(ctx, `SELECT id, number, repo_slug, title, description, source_branch, target_branch, status, author_user_id, merge_sha, created_at, updated_at, merged_at FROM pull_requests ORDER BY created_at ASC, number ASC`)
	if err != nil {
		return nil, err
	}
	defer prRows.Close()
	for prRows.Next() {
		var pr PullRequest
		if err := prRows.Scan(
			&pr.ID, &pr.Number, &pr.RepoSlug, &pr.Title, &pr.Description, &pr.SourceBranch, &pr.TargetBranch,
			&pr.Status, &pr.AuthorUserID, &pr.MergeSHA, &pr.CreatedAt, &pr.UpdatedAt, &pr.MergedAt,
		); err != nil {
			return nil, err
		}
		snap.PullRequests = append(snap.PullRequests, pr)
	}

	skRows, err := s.db.QueryContext(ctx, `SELECT id, user_id, title, public_key, fingerprint, created_at FROM ssh_keys ORDER BY created_at ASC`)
	if err != nil {
		return nil, err
	}
	defer skRows.Close()
	for skRows.Next() {
		var sk SSHKey
		if err := skRows.Scan(&sk.ID, &sk.UserID, &sk.Title, &sk.PublicKey, &sk.Fingerprint, &sk.CreatedAt); err != nil {
			return nil, err
		}
		snap.SSHKeys = append(snap.SSHKeys, sk)
	}

	bRows, err := s.db.QueryContext(ctx, `SELECT id, channel_id, uploader_id, chunk_count, total_bytes, cipher_sha256, storage_driver, completed, created_at FROM encrypted_blobs ORDER BY created_at ASC`)
	if err != nil {
		return nil, err
	}
	defer bRows.Close()
	for bRows.Next() {
		var b EncryptedBlob
		var comp int
		if err := bRows.Scan(&b.ID, &b.ChannelID, &b.UploaderID, &b.ChunkCount, &b.TotalBytes, &b.CipherSHA256, &b.StorageDriver, &comp, &b.CreatedAt); err != nil {
			return nil, err
		}
		b.Completed = comp == 1
		snap.EncryptedBlobs = append(snap.EncryptedBlobs, b)
	}

	hasher := sha256.New()
	mRows, err := s.db.QueryContext(ctx, `SELECT seq_id, id, channel_id, sender_user_id, sender_device_id, epoch, cipher_suite, ciphertext_envelope, signature_b64, has_code_snippet, created_at FROM encrypted_messages ORDER BY seq_id ASC`)
	if err != nil {
		return nil, err
	}
	defer mRows.Close()
	for mRows.Next() {
		var m EncryptedMessage
		var hasCode int
		if err := mRows.Scan(&m.SeqID, &m.ID, &m.ChannelID, &m.SenderUserID, &m.SenderDeviceID, &m.Epoch, &m.CipherSuite, &m.CiphertextEnvelope, &m.SignatureB64, &hasCode, &m.CreatedAt); err != nil {
			return nil, err
		}
		m.HasCodeSnippet = hasCode == 1
		hasher.Write([]byte(m.ID))
		hasher.Write([]byte(m.CiphertextEnvelope))
		snap.Messages = append(snap.Messages, m)
	}
	snap.CiphertextSHA256 = hex.EncodeToString(hasher.Sum(nil))
	return snap, nil
}

// ImportSnapshot atomically imports a full snapshot into a freshly migrated target database and verifies SHA-256 integrity.
func (s *SQLStore) ImportSnapshot(ctx context.Context, snap *Snapshot) error {
	if err := s.Migrate(ctx); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	for _, u := range snap.Users {
		q := s.rebind(`INSERT INTO users (id, username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
		if _, err := tx.ExecContext(ctx, q, u.ID, u.Username, u.DisplayName, u.PasswordHash, u.Role, u.CreatedAt); err != nil {
			return fmt.Errorf("import user %s: %w", u.Username, err)
		}
	}
	for _, d := range snap.Devices {
		q := s.rebind(`INSERT INTO devices (id, user_id, label, identity_pub_key, exchange_pub_key, fingerprint, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
		if _, err := tx.ExecContext(ctx, q, d.ID, d.UserID, d.Label, d.IdentityPubKey, d.ExchangePubKey, d.Fingerprint, d.CreatedAt); err != nil {
			return fmt.Errorf("import device %s: %w", d.ID, err)
		}
	}
	for _, inv := range snap.Invites {
		q := s.rebind(`INSERT INTO invites (code, created_by, used_by, max_uses, uses, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (code) DO NOTHING`)
		if _, err := tx.ExecContext(ctx, q, inv.Code, inv.CreatedBy, inv.UsedBy, inv.MaxUses, inv.Uses, inv.CreatedAt); err != nil {
			return fmt.Errorf("import invite %s: %w", inv.Code, err)
		}
	}
	for _, ch := range snap.Channels {
		q := s.rebind(`INSERT INTO channels (id, slug, topic, kind, current_epoch, cipher_suite, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
		if _, err := tx.ExecContext(ctx, q, ch.ID, ch.Slug, ch.Topic, ch.Kind, ch.CurrentEpoch, ch.CipherSuite, ch.CreatedBy, ch.CreatedAt); err != nil {
			return fmt.Errorf("import channel %s: %w", ch.Slug, err)
		}
	}
	for _, cm := range snap.ChannelMembers {
		q := s.rebind(`INSERT INTO channel_members (channel_id, user_id, joined_at) VALUES (?, ?, ?) ON CONFLICT (channel_id, user_id) DO NOTHING`)
		if _, err := tx.ExecContext(ctx, q, cm.ChannelID, cm.UserID, cm.JoinedAt); err != nil {
			return fmt.Errorf("import member: %w", err)
		}
	}
	for _, k := range snap.WrappedEpochKeys {
		q := s.rebind(`INSERT INTO wrapped_epoch_keys (channel_id, epoch, recipient_device_id, sender_device_id, sender_exchange_pub_key, wrapped_key_b64, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (channel_id, epoch, recipient_device_id) DO NOTHING`)
		if _, err := tx.ExecContext(ctx, q, k.ChannelID, k.Epoch, k.RecipientDevice, k.SenderDevice, k.SenderExchangePK, k.WrappedKeyB64, k.CreatedAt); err != nil {
			return fmt.Errorf("import wrapped key: %w", err)
		}
	}
	for _, r := range snap.Repositories {
		priv := 0
		if r.IsPrivate {
			priv = 1
		}
		q := s.rebind(`INSERT INTO repositories (id, slug, description, default_branch, linked_channel_id, is_private, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
		if _, err := tx.ExecContext(ctx, q, r.ID, r.Slug, r.Description, r.DefaultBranch, r.LinkedChannelID, priv, r.CreatedBy, r.CreatedAt, r.UpdatedAt); err != nil {
			return fmt.Errorf("import repository %s: %w", r.Slug, err)
		}
	}
	for _, pr := range snap.PullRequests {
		q := s.rebind(`INSERT INTO pull_requests (id, number, repo_slug, title, description, source_branch, target_branch, status, author_user_id, merge_sha, created_at, updated_at, merged_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
		if _, err := tx.ExecContext(ctx, q,
			pr.ID, pr.Number, pr.RepoSlug, pr.Title, pr.Description, pr.SourceBranch, pr.TargetBranch,
			pr.Status, pr.AuthorUserID, pr.MergeSHA, pr.CreatedAt, pr.UpdatedAt, pr.MergedAt,
		); err != nil {
			return fmt.Errorf("import pull request #%d (%s): %w", pr.Number, pr.RepoSlug, err)
		}
	}
	for _, sk := range snap.SSHKeys {
		q := s.rebind(`INSERT INTO ssh_keys (id, user_id, title, public_key, fingerprint, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
		if _, err := tx.ExecContext(ctx, q, sk.ID, sk.UserID, sk.Title, sk.PublicKey, sk.Fingerprint, sk.CreatedAt); err != nil {
			return fmt.Errorf("import ssh key %s: %w", sk.ID, err)
		}
	}
	for _, b := range snap.EncryptedBlobs {
		comp := 0
		if b.Completed {
			comp = 1
		}
		q := s.rebind(`INSERT INTO encrypted_blobs (id, channel_id, uploader_id, chunk_count, total_bytes, cipher_sha256, storage_driver, completed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
		if _, err := tx.ExecContext(ctx, q, b.ID, b.ChannelID, b.UploaderID, b.ChunkCount, b.TotalBytes, b.CipherSHA256, b.StorageDriver, comp, b.CreatedAt); err != nil {
			return fmt.Errorf("import blob %s: %w", b.ID, err)
		}
	}
	for _, m := range snap.Messages {
		hasCode := 0
		if m.HasCodeSnippet {
			hasCode = 1
		}
		q := s.rebind(`INSERT INTO encrypted_messages (seq_id, id, channel_id, sender_user_id, sender_device_id, epoch, cipher_suite, ciphertext_envelope, signature_b64, has_code_snippet, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
		if _, err := tx.ExecContext(ctx, q, m.SeqID, m.ID, m.ChannelID, m.SenderUserID, m.SenderDeviceID, m.Epoch, m.CipherSuite, m.CiphertextEnvelope, m.SignatureB64, hasCode, m.CreatedAt); err != nil {
			return fmt.Errorf("import message %s: %w", m.ID, err)
		}
	}
	if s.dialect == "postgres" && len(snap.Messages) > 0 {
		if _, err := tx.ExecContext(ctx, `SELECT setval(pg_get_serial_sequence('encrypted_messages', 'seq_id'), (SELECT COALESCE(MAX(seq_id), 1) FROM encrypted_messages))`); err != nil {
			return fmt.Errorf("sync postgres sequence: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return err
	}

	verifySnap, err := s.ExportSnapshot(ctx)
	if err != nil {
		return fmt.Errorf("verify destination snapshot: %w", err)
	}
	if verifySnap.CiphertextSHA256 != snap.CiphertextSHA256 {
		return fmt.Errorf("ciphertext integrity mismatch: got %s, want %s", verifySnap.CiphertextSHA256, snap.CiphertextSHA256)
	}
	return nil
}

func isUniqueErr(err error) bool {
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "unique") || strings.Contains(msg, "duplicate")
}
