package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"

	"github.com/Raul894123/DevBunker/internal/auth"
	"github.com/Raul894123/DevBunker/internal/blob"
	"github.com/Raul894123/DevBunker/internal/chat"
	"github.com/Raul894123/DevBunker/internal/config"
	"github.com/Raul894123/DevBunker/internal/git"
	"github.com/Raul894123/DevBunker/internal/storage"
)

var validSlugRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-_]{1,38}$`)

type contextKey string

const claimsKey contextKey = "claims"

type Server struct {
	cfg       config.Config
	store     storage.Store
	forge     *git.Forge
	blobs     blob.Store
	tokens    *auth.TokenManager
	hub       *chat.Hub
	webFS     fs.FS
	startedAt time.Time
}

func New(cfg config.Config, store storage.Store, forge *git.Forge, blobs blob.Store, tokens *auth.TokenManager, webFS fs.FS) *Server {
	s := &Server{
		cfg:       cfg,
		store:     store,
		forge:     forge,
		blobs:     blobs,
		tokens:    tokens,
		hub:       chat.NewHub(),
		webFS:     webFS,
		startedAt: time.Now(),
	}
	if forge != nil {
		forge.OnPush = s.handleForgePushEvent
	}
	return s
}

func (s *Server) handleForgePushEvent(ev git.PushNotification) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	now := time.Now().UnixMilli()
	_ = s.store.TouchRepositoryUpdated(ctx, ev.RepoSlug, now)

	var linkedChannel string
	if repo, err := s.store.GetRepositoryBySlug(ctx, ev.RepoSlug); err == nil {
		linkedChannel = repo.LinkedChannelID
	}
	s.hub.BroadcastAll(chat.Event{
		Type:    "repo.pushed",
		Channel: linkedChannel,
		Payload: ev,
	})
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	// Public node status & onboarding check
	mux.HandleFunc("GET /api/v1/node/status", s.handleNodeStatus)
	mux.HandleFunc("POST /api/v1/auth/register", s.handleRegister)
	mux.HandleFunc("POST /api/v1/auth/login", s.handleLogin)

	// Authenticated User & Invite endpoints
	mux.HandleFunc("GET /api/v1/me", s.withAuth(s.handleMe))
	mux.HandleFunc("GET /api/v1/users", s.withAuth(s.handleListUsers))
	mux.HandleFunc("POST /api/v1/users/{id}/revoke", s.withAuth(s.handleRevokeUser))
	mux.HandleFunc("POST /api/v1/invites", s.withAuth(s.handleCreateInvite))
	mux.HandleFunc("GET /api/v1/invites", s.withAuth(s.handleListInvites))

	// E2EE Channels & Messages
	mux.HandleFunc("GET /api/v1/channels", s.withAuth(s.handleListChannels))
	mux.HandleFunc("POST /api/v1/channels", s.withAuth(s.handleCreateChannel))
	mux.HandleFunc("GET /api/v1/channels/{id}/devices", s.withAuth(s.handleListChannelDevices))
	mux.HandleFunc("GET /api/v1/channels/{id}/epoch-keys", s.withAuth(s.handleGetEpochKeys))
	mux.HandleFunc("POST /api/v1/channels/{id}/epoch-keys", s.withAuth(s.handleSaveEpochKeys))
	mux.HandleFunc("POST /api/v1/channels/{id}/rotate-epoch", s.withAuth(s.handleRotateChannelEpoch))
	mux.HandleFunc("GET /api/v1/channels/{id}/messages", s.withAuth(s.handleListMessages))
	mux.HandleFunc("POST /api/v1/channels/{id}/messages", s.withAuth(s.handlePostMessage))

	// Local Git Forge, Pull Requests & Chat-to-Repo Bridge
	mux.HandleFunc("GET /api/v1/repos", s.withAuth(s.handleListRepos))
	mux.HandleFunc("POST /api/v1/repos", s.withAuth(s.handleCreateRepo))
	mux.HandleFunc("GET /api/v1/repos/{slug}/branches", s.withAuth(s.handleRepoBranches))
	mux.HandleFunc("GET /api/v1/repos/{slug}/tree", s.withAuth(s.handleRepoTree))
	mux.HandleFunc("GET /api/v1/repos/{slug}/blob", s.withAuth(s.handleRepoBlob))
	mux.HandleFunc("GET /api/v1/repos/{slug}/commits", s.withAuth(s.handleRepoCommits))
	mux.HandleFunc("GET /api/v1/repos/{slug}/commits/{sha}", s.withAuth(s.handleRepoCommitDetail))
	mux.HandleFunc("POST /api/v1/repos/{slug}/chat-commit", s.withAuth(s.handleChatCommit))
	mux.HandleFunc("GET /api/v1/repos/{slug}/pulls", s.withAuth(s.handleListPullRequests))
	mux.HandleFunc("POST /api/v1/repos/{slug}/pulls", s.withAuth(s.handleCreatePullRequest))
	mux.HandleFunc("GET /api/v1/repos/{slug}/pulls/{id}", s.withAuth(s.handleGetPullRequest))
	mux.HandleFunc("POST /api/v1/repos/{slug}/pulls/{id}/merge", s.withAuth(s.handleMergePullRequest))
	mux.HandleFunc("POST /api/v1/repos/{slug}/pulls/{id}/close", s.withAuth(s.handleClosePullRequest))

	// SSH Public Keys Management
	mux.HandleFunc("GET /api/v1/ssh-keys", s.withAuth(s.handleListSSHKeys))
	mux.HandleFunc("POST /api/v1/ssh-keys", s.withAuth(s.handleCreateSSHKey))
	mux.HandleFunc("DELETE /api/v1/ssh-keys/{id}", s.withAuth(s.handleDeleteSSHKey))

	// Encrypted Chunked Media Blobs (Phase 3: Voice, Photos, Video)
	mux.HandleFunc("POST /api/v1/channels/{id}/blobs", s.withAuth(s.handleInitBlob))
	mux.HandleFunc("PUT /api/v1/blobs/{blobId}/chunks/{index}", s.withAuth(s.handlePutBlobChunk))
	mux.HandleFunc("POST /api/v1/blobs/{blobId}/complete", s.withAuth(s.handleCompleteBlob))
	mux.HandleFunc("GET /api/v1/blobs/{blobId}/chunks/{index}", s.withAuth(s.handleGetBlobChunk))

	// Real-time WebSocket E2EE relay
	mux.HandleFunc("GET /api/v1/ws", s.handleWebSocket)

	// Git Smart HTTP transport (/git/<slug>.git/...) + Embedded Web UI fallback
	mux.HandleFunc("/git/", s.handleGitHTTP)
	mux.Handle("/", s.rootDispatcher())

	return s.securityHeaders(mux)
}

func (s *Server) rootDispatcher() http.Handler {
	spa := s.spaHandler()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Also support root-level /<slug>.git/info/refs, /<slug>.git/git-upload-pack, /<slug>.git/git-receive-pack
		if strings.Contains(r.URL.Path, ".git/") {
			s.handleGitHTTP(w, r)
			return
		}
		spa.ServeHTTP(w, r)
	})
}

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		if s.cfg.Server.AirGapped {
			w.Header().Set("Content-Security-Policy",
				"default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data: blob:; media-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self' data:;")
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) withAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		raw := strings.TrimSpace(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer"))
		if raw == "" {
			writeError(w, http.StatusUnauthorized, "missing authorization token")
			return
		}
		claims, err := s.tokens.Verify(raw)
		if err != nil {
			writeError(w, http.StatusUnauthorized, err.Error())
			return
		}
		user, err := s.store.GetUserByID(r.Context(), claims.UserID)
		if err != nil || user.Role == "revoked" {
			writeError(w, http.StatusUnauthorized, "session revoked")
			return
		}
		claims.Role = user.Role
		ctx := context.WithValue(r.Context(), claimsKey, claims)
		next(w, r.WithContext(ctx))
	}
}

func getClaims(r *http.Request) *auth.Claims {
	c, _ := r.Context().Value(claimsKey).(*auth.Claims)
	return c
}

func (s *Server) handleNodeStatus(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	userCount, err := s.store.CountUsers(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to query node status")
		return
	}
	msgCount, _ := s.store.CountAllMessages(ctx)
	repos, _ := s.store.ListRepositories(ctx)
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)

	writeJSON(w, http.StatusOK, map[string]any{
		"name":                 "DevBunker",
		"version":              "0.7.0",
		"initialized":          userCount > 0,
		"user_count":           userCount,
		"repo_count":           len(repos),
		"encrypted_messages":   msgCount,
		"active_ws_sessions":   s.hub.ActiveConnections(),
		"online_user_ids":      s.hub.OnlineUserIDs(),
		"database_driver":      s.store.DriverName(),
		"media_driver":         s.cfg.Media.Driver,
		"git_enabled":          s.cfg.Git.Enabled,
		"git_ssh_enabled":      s.cfg.Git.SSHEnabled,
		"git_ssh_port":         s.cfg.Git.SSHPort,
		"air_gapped":           s.cfg.Server.AirGapped,
		"registration_mode":    s.cfg.Security.RegistrationMode,
		"default_cipher_suite": s.cfg.Security.DefaultCipherSuite,
		"telemetry":            "disabled_permanently",
		"memory_alloc_mb":      float64(mem.Alloc) / (1024 * 1024),
		"uptime_seconds":       int64(time.Since(s.startedAt).Seconds()),
	})
}

type authRequest struct {
	Username       string `json:"username"`
	DisplayName    string `json:"display_name"`
	Password       string `json:"password"`
	InviteCode     string `json:"invite_code"`
	DeviceID       string `json:"device_id"`
	DeviceLabel    string `json:"device_label"`
	IdentityPubKey string `json:"identity_pub_key"`
	ExchangePubKey string `json:"exchange_pub_key"`
	Fingerprint    string `json:"fingerprint"`
}

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	var req authRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	req.Username = strings.ToLower(strings.TrimSpace(req.Username))
	if !validSlugRe.MatchString(req.Username) {
		writeError(w, http.StatusBadRequest, "username must be 2-39 lowercase alphanumeric, '-' or '_' characters")
		return
	}
	if len(req.Password) < 8 {
		writeError(w, http.StatusBadRequest, "password must be at least 8 characters")
		return
	}
	if req.DeviceID == "" || req.IdentityPubKey == "" || req.ExchangePubKey == "" {
		writeError(w, http.StatusBadRequest, "client E2EE device keys are required")
		return
	}
	if strings.TrimSpace(req.DisplayName) == "" {
		req.DisplayName = req.Username
	}
	if strings.TrimSpace(req.DeviceLabel) == "" {
		req.DeviceLabel = "Workstation"
	}

	ctx := r.Context()
	count, err := s.store.CountUsers(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "storage error")
		return
	}

	role := "member"
	isFirstOwner := count == 0
	if isFirstOwner {
		role = "owner"
	} else if s.cfg.Security.RegistrationMode == "invite_only" {
		if strings.TrimSpace(req.InviteCode) == "" {
			writeError(w, http.StatusForbidden, "invite code required to join this bunker")
			return
		}
	}

	userID, err := auth.GenerateRandomCode(12)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "generate user id failed")
		return
	}

	if !isFirstOwner && s.cfg.Security.RegistrationMode == "invite_only" {
		if err := s.store.ConsumeInvite(ctx, req.InviteCode, userID); err != nil {
			writeError(w, http.StatusForbidden, err.Error())
			return
		}
	}

	pwHash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "hash password failed")
		return
	}

	now := time.Now().UnixMilli()
	user := storage.User{
		ID:           userID,
		Username:     req.Username,
		DisplayName:  strings.TrimSpace(req.DisplayName),
		PasswordHash: pwHash,
		Role:         role,
		CreatedAt:    now,
	}
	if err := s.store.CreateUser(ctx, user); err != nil {
		if errors.Is(err, storage.ErrAlreadyExists) {
			writeError(w, http.StatusConflict, "username is already taken")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	dev := storage.Device{
		ID:             req.DeviceID,
		UserID:         user.ID,
		Label:          req.DeviceLabel,
		IdentityPubKey: req.IdentityPubKey,
		ExchangePubKey: req.ExchangePubKey,
		Fingerprint:    req.Fingerprint,
		CreatedAt:      now,
	}
	if err := s.store.UpsertDevice(ctx, dev); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to register E2EE device keys")
		return
	}

	if isFirstOwner {
		defaults := []struct {
			slug  string
			topic string
			kind  string
		}{
			{"general", "Encrypted engineering operations & daily sync", "team"},
			{"core-repo", "Code patches, diffs & direct commits to core-repo.git", "repo"},
		}
		var repoChannelID string
		for _, d := range defaults {
			chID, _ := auth.GenerateRandomCode(10)
			ch := storage.Channel{
				ID:           chID,
				Slug:         d.slug,
				Topic:        d.topic,
				Kind:         d.kind,
				CurrentEpoch: 1,
				CipherSuite:  s.cfg.Security.DefaultCipherSuite,
				CreatedBy:    user.ID,
				CreatedAt:    now,
			}
			_ = s.store.CreateChannel(ctx, ch)
			_ = s.store.AddChannelMember(ctx, ch.ID, user.ID, now)
			if d.slug == "core-repo" {
				repoChannelID = chID
			}
		}
		// Also bootstrap a ready-to-use default bare Git repository "core-repo"
		if s.forge != nil {
			repoID, _ := auth.GenerateRandomCode(10)
			_ = s.forge.InitBare(ctx, "core-repo", "main")
			_ = s.store.CreateRepository(ctx, storage.Repository{
				ID:              repoID,
				Slug:            "core-repo",
				Description:     "Primary team Git repository linked to #core-repo",
				DefaultBranch:   "main",
				LinkedChannelID: repoChannelID,
				IsPrivate:       true,
				CreatedBy:       user.ID,
				CreatedAt:       now,
				UpdatedAt:       now,
			})
		}
	} else {
		allCh, _ := s.store.ListAllChannels(ctx)
		for _, ch := range allCh {
			_ = s.store.AddChannelMember(ctx, ch.ID, user.ID, now)
			s.notifyChannelMembers(ctx, ch.ID, chat.Event{
				Type:    "member.joined",
				Channel: ch.ID,
				Payload: map[string]any{
					"channel_id": ch.ID,
					"user_id":    user.ID,
					"username":   user.Username,
					"device":     dev,
				},
			})
		}
	}

	token, err := s.tokens.Issue(user.ID, dev.ID, user.Username, user.Role)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "issue session token failed")
		return
	}

	user.PasswordHash = ""
	writeJSON(w, http.StatusCreated, map[string]any{
		"token":  token,
		"user":   user,
		"device": dev,
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req authRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	ctx := r.Context()
	user, err := s.store.GetUserByUsername(ctx, req.Username)
	if err != nil {
		writeError(w, http.StatusUnauthorized, auth.ErrInvalidCredentials.Error())
		return
	}
	if user.Role == "revoked" {
		writeError(w, http.StatusForbidden, "account has been revoked")
		return
	}
	ok, err := auth.VerifyPassword(req.Password, user.PasswordHash)
	if err != nil || !ok {
		writeError(w, http.StatusUnauthorized, auth.ErrInvalidCredentials.Error())
		return
	}

	if req.DeviceID == "" || req.IdentityPubKey == "" || req.ExchangePubKey == "" {
		writeError(w, http.StatusBadRequest, "client E2EE device keys are required")
		return
	}
	if strings.TrimSpace(req.DeviceLabel) == "" {
		req.DeviceLabel = "Workstation"
	}

	dev := storage.Device{
		ID:             req.DeviceID,
		UserID:         user.ID,
		Label:          req.DeviceLabel,
		IdentityPubKey: req.IdentityPubKey,
		ExchangePubKey: req.ExchangePubKey,
		Fingerprint:    req.Fingerprint,
		CreatedAt:      time.Now().UnixMilli(),
	}
	if err := s.store.UpsertDevice(ctx, dev); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update device keys")
		return
	}

	token, err := s.tokens.Issue(user.ID, dev.ID, user.Username, user.Role)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "issue token failed")
		return
	}

	user.PasswordHash = ""
	writeJSON(w, http.StatusOK, map[string]any{
		"token":  token,
		"user":   user,
		"device": dev,
	})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	user, err := s.store.GetUserByID(r.Context(), claims.UserID)
	if err != nil {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	user.PasswordHash = ""
	dev, _ := s.store.GetDevice(r.Context(), claims.DeviceID)
	writeJSON(w, http.StatusOK, map[string]any{
		"user":   user,
		"device": dev,
	})
}

func (s *Server) handleListUsers(w http.ResponseWriter, r *http.Request) {
	users, err := s.store.ListUsers(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"users":           users,
		"online_user_ids": s.hub.OnlineUserIDs(),
	})
}

func (s *Server) handleRevokeUser(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	if claims.Role != "owner" {
		writeError(w, http.StatusForbidden, "only bunker owner can revoke members")
		return
	}
	targetID := strings.TrimSpace(r.PathValue("id"))
	if targetID == "" {
		writeError(w, http.StatusBadRequest, "user id is required")
		return
	}
	if targetID == claims.UserID {
		writeError(w, http.StatusBadRequest, "owner cannot revoke self")
		return
	}
	if err := s.store.RevokeUser(r.Context(), targetID); err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			writeError(w, http.StatusNotFound, "user not found")
			return
		}
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	s.hub.DisconnectUser(targetID)
	s.hub.BroadcastAll(chat.Event{
		Type: "member.revoked",
		Payload: map[string]any{
			"user_id":    targetID,
			"revoked_by": claims.Username,
		},
	})
	writeJSON(w, http.StatusOK, map[string]any{"revoked": targetID})
}

func (s *Server) handleCreateInvite(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	var body struct {
		MaxUses int `json:"max_uses"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	if body.MaxUses <= 0 || body.MaxUses > 500 {
		body.MaxUses = 10
	}
	raw, err := auth.GenerateRandomCode(9)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "generate invite failed")
		return
	}
	code := "BUNKER-" + strings.ToUpper(raw[:8])
	inv := storage.Invite{
		Code:      code,
		CreatedBy: claims.UserID,
		MaxUses:   body.MaxUses,
		CreatedAt: time.Now().UnixMilli(),
	}
	if err := s.store.CreateInvite(r.Context(), inv); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, inv)
}

func (s *Server) handleListInvites(w http.ResponseWriter, r *http.Request) {
	list, err := s.store.ListInvites(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"invites": list})
}

func (s *Server) handleListChannels(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	channels, err := s.store.ListChannelsForUser(r.Context(), claims.UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"channels": channels})
}

func (s *Server) handleCreateChannel(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	var req struct {
		Slug  string `json:"slug"`
		Topic string `json:"topic"`
		Kind  string `json:"kind"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	req.Slug = strings.ToLower(strings.TrimSpace(req.Slug))
	if !validSlugRe.MatchString(req.Slug) {
		writeError(w, http.StatusBadRequest, "channel slug must be 2-39 lowercase letters, digits, '-' or '_'")
		return
	}
	if req.Kind != "repo" && req.Kind != "team" {
		req.Kind = "team"
	}

	ctx := r.Context()
	chID, _ := auth.GenerateRandomCode(10)
	now := time.Now().UnixMilli()
	ch := storage.Channel{
		ID:           chID,
		Slug:         req.Slug,
		Topic:        strings.TrimSpace(req.Topic),
		Kind:         req.Kind,
		CurrentEpoch: 1,
		CipherSuite:  s.cfg.Security.DefaultCipherSuite,
		CreatedBy:    claims.UserID,
		CreatedAt:    now,
	}
	if err := s.store.CreateChannel(ctx, ch); err != nil {
		if errors.Is(err, storage.ErrAlreadyExists) {
			writeError(w, http.StatusConflict, "channel slug already exists")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	users, _ := s.store.ListUsers(ctx)
	memberIDs := make([]string, 0, len(users))
	for _, u := range users {
		_ = s.store.AddChannelMember(ctx, ch.ID, u.ID, now)
		memberIDs = append(memberIDs, u.ID)
	}
	ch.MemberCount = len(memberIDs)

	s.hub.BroadcastUsers(memberIDs, chat.Event{
		Type:    "channel.new",
		Channel: ch.ID,
		Payload: ch,
	})
	writeJSON(w, http.StatusCreated, ch)
}

func (s *Server) handleListChannelDevices(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	chID := r.PathValue("id")
	ok, err := s.store.IsChannelMember(r.Context(), chID, claims.UserID)
	if err != nil || !ok {
		writeError(w, http.StatusForbidden, "not a member of this channel")
		return
	}
	devs, err := s.store.ListChannelDevices(r.Context(), chID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"devices": devs})
}

func (s *Server) handleGetEpochKeys(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	chID := r.PathValue("id")
	ok, err := s.store.IsChannelMember(r.Context(), chID, claims.UserID)
	if err != nil || !ok {
		writeError(w, http.StatusForbidden, "not a member of this channel")
		return
	}
	keys, err := s.store.GetWrappedEpochKeysForDevice(r.Context(), chID, claims.DeviceID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"wrapped_keys": keys})
}

func (s *Server) handleSaveEpochKeys(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	chID := r.PathValue("id")
	ctx := r.Context()
	ok, err := s.store.IsChannelMember(ctx, chID, claims.UserID)
	if err != nil || !ok {
		writeError(w, http.StatusForbidden, "not a member of this channel")
		return
	}

	var req struct {
		WrappedKeys []storage.WrappedEpochKey `json:"wrapped_keys"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.WrappedKeys) == 0 {
		writeError(w, http.StatusBadRequest, "wrapped_keys array required")
		return
	}

	now := time.Now().UnixMilli()
	for i := range req.WrappedKeys {
		req.WrappedKeys[i].ChannelID = chID
		req.WrappedKeys[i].SenderDevice = claims.DeviceID
		req.WrappedKeys[i].CreatedAt = now
	}
	if err := s.store.SaveWrappedEpochKeys(ctx, req.WrappedKeys); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.notifyChannelMembers(ctx, chID, chat.Event{
		Type:    "epoch.key",
		Channel: chID,
		Payload: map[string]any{"channel_id": chID, "updated_by": claims.DeviceID},
	})
	writeJSON(w, http.StatusOK, map[string]any{"saved": len(req.WrappedKeys)})
}

func (s *Server) handleRotateChannelEpoch(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	chID := r.PathValue("id")
	ctx := r.Context()
	ok, err := s.store.IsChannelMember(ctx, chID, claims.UserID)
	if err != nil || !ok {
		writeError(w, http.StatusForbidden, "not a member of this channel")
		return
	}

	var req struct {
		Epoch       int64                     `json:"epoch"`
		WrappedKeys []storage.WrappedEpochKey `json:"wrapped_keys"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.WrappedKeys) == 0 {
		writeError(w, http.StatusBadRequest, "epoch and wrapped_keys array are required")
		return
	}

	ch, err := s.store.GetChannel(ctx, chID)
	if err != nil {
		writeError(w, http.StatusNotFound, "channel not found")
		return
	}
	if req.Epoch != ch.CurrentEpoch+1 {
		writeError(w, http.StatusConflict, "stale channel epoch")
		return
	}

	now := time.Now().UnixMilli()
	for i := range req.WrappedKeys {
		req.WrappedKeys[i].ChannelID = chID
		req.WrappedKeys[i].Epoch = req.Epoch
		req.WrappedKeys[i].SenderDevice = claims.DeviceID
		req.WrappedKeys[i].CreatedAt = now
	}
	if err := s.store.SaveWrappedEpochKeys(ctx, req.WrappedKeys); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := s.store.UpdateChannelEpoch(ctx, chID, req.Epoch); err != nil {
		writeError(w, http.StatusConflict, err.Error())
		return
	}

	s.notifyChannelMembers(ctx, chID, chat.Event{
		Type:    "epoch.rotated",
		Channel: chID,
		Payload: map[string]any{
			"channel_id": chID,
			"epoch":      req.Epoch,
			"rotated_by": claims.Username,
		},
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"channel_id":    chID,
		"epoch":         req.Epoch,
		"wrapped_count": len(req.WrappedKeys),
	})
}

func (s *Server) handleListMessages(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	chID := r.PathValue("id")
	ok, err := s.store.IsChannelMember(r.Context(), chID, claims.UserID)
	if err != nil || !ok {
		writeError(w, http.StatusForbidden, "not a member of this channel")
		return
	}
	sinceSeq, _ := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
	msgs, err := s.store.ListEncryptedMessages(r.Context(), chID, sinceSeq, 200)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"messages": msgs})
}

func (s *Server) handlePostMessage(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	chID := r.PathValue("id")
	ctx := r.Context()
	ok, err := s.store.IsChannelMember(ctx, chID, claims.UserID)
	if err != nil || !ok {
		writeError(w, http.StatusForbidden, "not a member of this channel")
		return
	}

	var req struct {
		Epoch              int64  `json:"epoch"`
		CipherSuite        string `json:"cipher_suite"`
		CiphertextEnvelope string `json:"ciphertext_envelope"`
		SignatureB64       string `json:"signature_b64"`
		HasCodeSnippet     bool   `json:"has_code_snippet"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if strings.TrimSpace(req.CiphertextEnvelope) == "" || strings.TrimSpace(req.SignatureB64) == "" {
		writeError(w, http.StatusBadRequest, "ciphertext_envelope and signature_b64 are required")
		return
	}
	if req.Epoch <= 0 {
		req.Epoch = 1
	}
	if req.CipherSuite == "" {
		req.CipherSuite = s.cfg.Security.DefaultCipherSuite
	}

	msgID, _ := auth.GenerateRandomCode(12)
	stored, err := s.store.AppendEncryptedMessage(ctx, storage.EncryptedMessage{
		ID:                 msgID,
		ChannelID:          chID,
		SenderUserID:       claims.UserID,
		SenderDeviceID:     claims.DeviceID,
		Epoch:              req.Epoch,
		CipherSuite:        req.CipherSuite,
		CiphertextEnvelope: req.CiphertextEnvelope,
		SignatureB64:       req.SignatureB64,
		HasCodeSnippet:     req.HasCodeSnippet,
		CreatedAt:          time.Now().UnixMilli(),
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.notifyChannelMembers(ctx, chID, chat.Event{
		Type:    "message.new",
		Channel: chID,
		Payload: stored,
	})
	writeJSON(w, http.StatusCreated, stored)
}

// --- Phase 2: Local Git Forge & Chat-to-Repo Handlers ---

type repoResponse struct {
	storage.Repository
	HTTPCloneURL string           `json:"http_clone_url"`
	SSHCloneURL  string           `json:"ssh_clone_url"`
	Branches     []git.BranchInfo `json:"branches"`
	HeadCommit   *git.CommitInfo  `json:"head_commit,omitempty"`
}

func (s *Server) enrichRepo(ctx context.Context, r *http.Request, repo storage.Repository) repoResponse {
	scheme := "http"
	if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
		scheme = "https"
	}
	hostOnly := r.Host
	if idx := strings.IndexByte(hostOnly, ':'); idx > 0 {
		hostOnly = hostOnly[:idx]
	}
	if hostOnly == "" {
		hostOnly = s.cfg.Server.Domain
	}

	out := repoResponse{
		Repository:   repo,
		HTTPCloneURL: fmt.Sprintf("%s://%s/git/%s.git", scheme, r.Host, repo.Slug),
		SSHCloneURL:  fmt.Sprintf("ssh://git@%s:%d/%s.git", hostOnly, s.cfg.Git.SSHPort, repo.Slug),
		Branches:     []git.BranchInfo{},
	}

	if s.forge != nil {
		// Ensure bare dir exists on disk even after DB switch
		if p, err := s.forge.RepoPath(repo.Slug); err == nil {
			_ = p
		}
		branches, _ := s.forge.ListBranches(ctx, repo.Slug)
		if branches != nil {
			out.Branches = branches
		}
		commits, _ := s.forge.ListCommits(ctx, repo.Slug, repo.DefaultBranch, 1)
		if len(commits) == 0 && len(branches) > 0 {
			commits, _ = s.forge.ListCommits(ctx, repo.Slug, branches[0].Name, 1)
		}
		if len(commits) > 0 {
			out.HeadCommit = &commits[0]
		}
	}
	return out
}

func (s *Server) handleListRepos(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	repos, err := s.store.ListRepositories(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	enriched := make([]repoResponse, 0, len(repos))
	for _, repo := range repos {
		enriched = append(enriched, s.enrichRepo(ctx, r, repo))
	}
	writeJSON(w, http.StatusOK, map[string]any{"repositories": enriched})
}

func (s *Server) handleCreateRepo(w http.ResponseWriter, r *http.Request) {
	if s.forge == nil {
		writeError(w, http.StatusServiceUnavailable, "git engine is disabled")
		return
	}
	claims := getClaims(r)
	var req struct {
		Slug            string `json:"slug"`
		Description     string `json:"description"`
		DefaultBranch   string `json:"default_branch"`
		LinkedChannelID string `json:"linked_channel_id"`
		IsPrivate       *bool  `json:"is_private"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	req.Slug = strings.ToLower(strings.TrimSpace(req.Slug))
	if !validSlugRe.MatchString(req.Slug) {
		writeError(w, http.StatusBadRequest, "repository slug must be 2-39 lowercase alphanumeric, '-' or '_'")
		return
	}
	if strings.TrimSpace(req.DefaultBranch) == "" {
		req.DefaultBranch = "main"
	}
	isPriv := true
	if req.IsPrivate != nil {
		isPriv = *req.IsPrivate
	}

	ctx := r.Context()
	now := time.Now().UnixMilli()

	// Auto-create or link E2EE channel if none specified
	linkedCh := strings.TrimSpace(req.LinkedChannelID)
	if linkedCh == "" {
		if existingCh, err := s.store.GetChannelBySlug(ctx, req.Slug); err == nil {
			linkedCh = existingCh.ID
		} else {
			chID, _ := auth.GenerateRandomCode(10)
			ch := storage.Channel{
				ID:           chID,
				Slug:         req.Slug,
				Topic:        fmt.Sprintf("Linked E2EE channel for %s.git", req.Slug),
				Kind:         "repo",
				CurrentEpoch: 1,
				CipherSuite:  s.cfg.Security.DefaultCipherSuite,
				CreatedBy:    claims.UserID,
				CreatedAt:    now,
			}
			if err := s.store.CreateChannel(ctx, ch); err == nil {
				linkedCh = ch.ID
				users, _ := s.store.ListUsers(ctx)
				memberIDs := make([]string, 0, len(users))
				for _, u := range users {
					_ = s.store.AddChannelMember(ctx, ch.ID, u.ID, now)
					memberIDs = append(memberIDs, u.ID)
				}
				s.hub.BroadcastUsers(memberIDs, chat.Event{
					Type:    "channel.new",
					Channel: ch.ID,
					Payload: ch,
				})
			}
		}
	}

	repoID, _ := auth.GenerateRandomCode(10)
	repo := storage.Repository{
		ID:              repoID,
		Slug:            req.Slug,
		Description:     strings.TrimSpace(req.Description),
		DefaultBranch:   req.DefaultBranch,
		LinkedChannelID: linkedCh,
		IsPrivate:       isPriv,
		CreatedBy:       claims.UserID,
		CreatedAt:       now,
		UpdatedAt:       now,
	}
	if err := s.store.CreateRepository(ctx, repo); err != nil {
		if errors.Is(err, storage.ErrAlreadyExists) {
			writeError(w, http.StatusConflict, "repository slug already exists")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := s.forge.InitBare(ctx, repo.Slug, repo.DefaultBranch); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	enriched := s.enrichRepo(ctx, r, repo)
	s.hub.BroadcastAll(chat.Event{
		Type:    "repo.created",
		Channel: repo.LinkedChannelID,
		Payload: enriched,
	})
	writeJSON(w, http.StatusCreated, enriched)
}

func (s *Server) handleRepoBranches(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	if _, err := s.store.GetRepositoryBySlug(r.Context(), slug); err != nil {
		writeError(w, http.StatusNotFound, "repository not found")
		return
	}
	branches, err := s.forge.ListBranches(r.Context(), slug)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"branches": branches})
}

func (s *Server) handleRepoTree(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	repo, err := s.store.GetRepositoryBySlug(r.Context(), slug)
	if err != nil {
		writeError(w, http.StatusNotFound, "repository not found")
		return
	}
	ref := r.URL.Query().Get("ref")
	if ref == "" {
		ref = repo.DefaultBranch
	}
	subPath := r.URL.Query().Get("path")
	entries, err := s.forge.ListTree(r.Context(), slug, ref, subPath)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ref":     ref,
		"path":    subPath,
		"entries": entries,
	})
}

func (s *Server) handleRepoBlob(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	repo, err := s.store.GetRepositoryBySlug(r.Context(), slug)
	if err != nil {
		writeError(w, http.StatusNotFound, "repository not found")
		return
	}
	ref := r.URL.Query().Get("ref")
	if ref == "" {
		ref = repo.DefaultBranch
	}
	filePath := r.URL.Query().Get("path")
	content, err := s.forge.ReadBlob(r.Context(), slug, ref, filePath)
	if err != nil {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ref":     ref,
		"path":    filePath,
		"content": content,
	})
}

func (s *Server) handleRepoCommits(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	repo, err := s.store.GetRepositoryBySlug(r.Context(), slug)
	if err != nil {
		writeError(w, http.StatusNotFound, "repository not found")
		return
	}
	ref := r.URL.Query().Get("ref")
	if ref == "" {
		ref = repo.DefaultBranch
	}
	commits, err := s.forge.ListCommits(r.Context(), slug, ref, 50)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"commits": commits})
}

func (s *Server) handleRepoCommitDetail(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	sha := r.PathValue("sha")
	if _, err := s.store.GetRepositoryBySlug(r.Context(), slug); err != nil {
		writeError(w, http.StatusNotFound, "repository not found")
		return
	}
	detail, err := s.forge.GetCommitDetail(r.Context(), slug, sha)
	if err != nil {
		writeError(w, http.StatusNotFound, "commit not found")
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *Server) handleChatCommit(w http.ResponseWriter, r *http.Request) {
	if s.forge == nil {
		writeError(w, http.StatusServiceUnavailable, "git engine disabled")
		return
	}
	claims := getClaims(r)
	slug := r.PathValue("slug")
	ctx := r.Context()

	repo, err := s.store.GetRepositoryBySlug(ctx, slug)
	if err != nil {
		writeError(w, http.StatusNotFound, "repository not found")
		return
	}

	var req struct {
		Branch   string `json:"branch"`
		FilePath string `json:"file_path"`
		Content  string `json:"content"`
		Mode     string `json:"mode"` // "file" or "patch"
		Message  string `json:"message"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if strings.TrimSpace(req.Content) == "" {
		writeError(w, http.StatusBadRequest, "code content cannot be empty")
		return
	}
	if req.Branch == "" {
		req.Branch = repo.DefaultBranch
	}
	if req.Mode != "patch" {
		req.Mode = "file"
		if strings.TrimSpace(req.FilePath) == "" {
			writeError(w, http.StatusBadRequest, "target file_path is required")
			return
		}
	}

	// Ensure bare directory is initialized if migrating from existing DB
	if repoPath, err := s.forge.RepoPath(repo.Slug); err == nil {
		if _, statErr := s.forge.ListBranches(ctx, repo.Slug); statErr != nil {
			_ = s.forge.InitBare(ctx, repo.Slug, repo.DefaultBranch)
		}
		_ = repoPath
	}

	commitInfo, err := s.forge.CommitDirect(ctx, git.DirectCommitRequest{
		RepoSlug:    repo.Slug,
		Branch:      req.Branch,
		FilePath:    req.FilePath,
		Content:     req.Content,
		Mode:        req.Mode,
		Message:     req.Message,
		AuthorName:  claims.Username,
		AuthorEmail: claims.Username + "@devbunker.local",
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"repo_slug": repo.Slug,
		"branch":    req.Branch,
		"commit":    commitInfo,
	})
}

// --- Local Pull Requests Handlers ---

func (s *Server) handleListPullRequests(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	repo, err := s.store.GetRepositoryBySlug(r.Context(), slug)
	if err != nil {
		writeError(w, http.StatusNotFound, "repository not found")
		return
	}
	pulls, err := s.store.ListPullRequests(r.Context(), repo.Slug)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if pulls == nil {
		pulls = []storage.PullRequest{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"pulls": pulls})
}

func (s *Server) handleCreatePullRequest(w http.ResponseWriter, r *http.Request) {
	if s.forge == nil {
		writeError(w, http.StatusServiceUnavailable, "git engine disabled")
		return
	}
	claims := getClaims(r)
	slug := r.PathValue("slug")
	ctx := r.Context()

	repo, err := s.store.GetRepositoryBySlug(ctx, slug)
	if err != nil {
		writeError(w, http.StatusNotFound, "repository not found")
		return
	}

	var req struct {
		Title        string `json:"title"`
		Description  string `json:"description"`
		SourceBranch string `json:"source_branch"`
		TargetBranch string `json:"target_branch"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	req.Title = strings.TrimSpace(req.Title)
	req.SourceBranch = strings.TrimSpace(req.SourceBranch)
	req.TargetBranch = strings.TrimSpace(req.TargetBranch)
	if req.TargetBranch == "" {
		req.TargetBranch = repo.DefaultBranch
	}
	if req.Title == "" || req.SourceBranch == "" {
		writeError(w, http.StatusBadRequest, "title and source_branch are required")
		return
	}
	if req.SourceBranch == req.TargetBranch {
		writeError(w, http.StatusBadRequest, "source_branch and target_branch must differ")
		return
	}

	diff, err := s.forge.DiffBranches(ctx, repo.Slug, req.TargetBranch, req.SourceBranch)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	rawID, _ := auth.GenerateRandomCode(10)
	now := time.Now().UnixMilli()
	created, err := s.store.CreatePullRequest(ctx, storage.PullRequest{
		ID:           "pr_" + rawID,
		RepoSlug:     repo.Slug,
		Title:        req.Title,
		Description:  strings.TrimSpace(req.Description),
		SourceBranch: diff.SourceBranch,
		TargetBranch: diff.TargetBranch,
		Status:       "open",
		AuthorUserID: claims.UserID,
		CreatedAt:    now,
		UpdatedAt:    now,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.hub.BroadcastAll(chat.Event{
		Type:    "pr.updated",
		Channel: repo.LinkedChannelID,
		Payload: map[string]any{
			"repo_slug": repo.Slug,
			"pull":      created,
		},
	})
	writeJSON(w, http.StatusCreated, map[string]any{
		"pull": created,
		"diff": diff,
	})
}

func (s *Server) handleGetPullRequest(w http.ResponseWriter, r *http.Request) {
	if s.forge == nil {
		writeError(w, http.StatusServiceUnavailable, "git engine disabled")
		return
	}
	slug := r.PathValue("slug")
	prID := r.PathValue("id")
	ctx := r.Context()

	pr, err := s.store.GetPullRequest(ctx, slug, prID)
	if err != nil {
		writeError(w, http.StatusNotFound, "pull request not found")
		return
	}

	resp := map[string]any{"pull": pr}
	if pr.Status == "open" {
		if diff, err := s.forge.DiffBranches(ctx, pr.RepoSlug, pr.TargetBranch, pr.SourceBranch); err == nil {
			resp["diff"] = diff
		}
	} else if pr.MergeSHA != "" {
		if detail, err := s.forge.GetCommitDetail(ctx, pr.RepoSlug, pr.MergeSHA); err == nil {
			resp["merge_commit"] = detail
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleMergePullRequest(w http.ResponseWriter, r *http.Request) {
	if s.forge == nil {
		writeError(w, http.StatusServiceUnavailable, "git engine disabled")
		return
	}
	claims := getClaims(r)
	slug := r.PathValue("slug")
	prID := r.PathValue("id")
	ctx := r.Context()

	repo, err := s.store.GetRepositoryBySlug(ctx, slug)
	if err != nil {
		writeError(w, http.StatusNotFound, "repository not found")
		return
	}
	pr, err := s.store.GetPullRequest(ctx, repo.Slug, prID)
	if err != nil {
		writeError(w, http.StatusNotFound, "pull request not found")
		return
	}
	if pr.Status != "open" {
		writeError(w, http.StatusConflict, "pull request is not open")
		return
	}

	mergeMsg := fmt.Sprintf("Merge PR #%d: %s", pr.Number, pr.Title)
	commitInfo, err := s.forge.MergeBranches(
		ctx,
		repo.Slug,
		pr.SourceBranch,
		pr.TargetBranch,
		mergeMsg,
		claims.Username,
		claims.Username+"@devbunker.local",
	)
	if err != nil {
		if errors.Is(err, git.ErrMergeConflict) || errors.Is(err, git.ErrNothingToMerge) {
			writeError(w, http.StatusConflict, err.Error())
			return
		}
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	now := time.Now().UnixMilli()
	if err := s.store.UpdatePullRequestStatus(ctx, pr.ID, "merged", commitInfo.SHA, now, now); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	pr.Status = "merged"
	pr.MergeSHA = commitInfo.SHA
	pr.UpdatedAt = now
	pr.MergedAt = now

	s.hub.BroadcastAll(chat.Event{
		Type:    "pr.updated",
		Channel: repo.LinkedChannelID,
		Payload: map[string]any{
			"repo_slug": repo.Slug,
			"pull":      pr,
		},
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"pull":   pr,
		"commit": commitInfo,
	})
}

func (s *Server) handleClosePullRequest(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	prID := r.PathValue("id")
	ctx := r.Context()

	repo, err := s.store.GetRepositoryBySlug(ctx, slug)
	if err != nil {
		writeError(w, http.StatusNotFound, "repository not found")
		return
	}
	pr, err := s.store.GetPullRequest(ctx, repo.Slug, prID)
	if err != nil {
		writeError(w, http.StatusNotFound, "pull request not found")
		return
	}
	if pr.Status != "open" {
		writeError(w, http.StatusConflict, "pull request is not open")
		return
	}

	now := time.Now().UnixMilli()
	if err := s.store.UpdatePullRequestStatus(ctx, pr.ID, "closed", "", now, 0); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	pr.Status = "closed"
	pr.UpdatedAt = now

	s.hub.BroadcastAll(chat.Event{
		Type:    "pr.updated",
		Channel: repo.LinkedChannelID,
		Payload: map[string]any{
			"repo_slug": repo.Slug,
			"pull":      pr,
		},
	})
	writeJSON(w, http.StatusOK, map[string]any{"pull": pr})
}

// --- SSH Public Keys Endpoints ---

func (s *Server) handleListSSHKeys(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	keys, err := s.store.ListSSHKeysByUser(r.Context(), claims.UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ssh_keys": keys})
}

func (s *Server) handleCreateSSHKey(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	var req struct {
		Title     string `json:"title"`
		PublicKey string `json:"public_key"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	normalized, fp, err := git.ParseAuthorizedPublicKey(req.PublicKey)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = "Workstation Key"
	}
	id, _ := auth.GenerateRandomCode(9)
	key := storage.SSHKey{
		ID:          id,
		UserID:      claims.UserID,
		Title:       title,
		PublicKey:   normalized,
		Fingerprint: fp,
		CreatedAt:   time.Now().UnixMilli(),
	}
	if err := s.store.CreateSSHKey(r.Context(), key); err != nil {
		if errors.Is(err, storage.ErrAlreadyExists) {
			writeError(w, http.StatusConflict, "this SSH public key is already registered")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, key)
}

func (s *Server) handleDeleteSSHKey(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	id := r.PathValue("id")
	if err := s.store.DeleteSSHKey(r.Context(), id, claims.UserID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": id})
}

// --- Phase 3: Encrypted Chunked Media Handlers ---

func (s *Server) handleInitBlob(w http.ResponseWriter, r *http.Request) {
	if s.blobs == nil {
		writeError(w, http.StatusServiceUnavailable, "media blob store is disabled")
		return
	}
	claims := getClaims(r)
	chID := r.PathValue("id")
	ctx := r.Context()

	ok, err := s.store.IsChannelMember(ctx, chID, claims.UserID)
	if err != nil || !ok {
		writeError(w, http.StatusForbidden, "not a member of this channel")
		return
	}

	rawID, err := auth.GenerateRandomCode(12)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "generate blob id failed")
		return
	}
	blobID := "blob_" + rawID

	rec := storage.EncryptedBlob{
		ID:            blobID,
		ChannelID:     chID,
		UploaderID:    claims.UserID,
		StorageDriver: s.blobs.DriverName(),
		Completed:     false,
		CreatedAt:     time.Now().UnixMilli(),
	}
	if err := s.store.CreateBlob(ctx, rec); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	chunkMB := s.cfg.Media.ChunkSizeMB
	if chunkMB <= 0 {
		chunkMB = 4
	}
	maxMB := s.cfg.Media.MaxAttachmentMB
	if maxMB <= 0 {
		maxMB = 512
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"blob_id":              blobID,
		"chunk_size_bytes":     chunkMB * 1024 * 1024,
		"max_attachment_bytes": int64(maxMB) * 1024 * 1024,
	})
}

func (s *Server) handlePutBlobChunk(w http.ResponseWriter, r *http.Request) {
	if s.blobs == nil {
		writeError(w, http.StatusServiceUnavailable, "media blob store is disabled")
		return
	}
	claims := getClaims(r)
	blobID := r.PathValue("blobId")
	idx, err := strconv.Atoi(r.PathValue("index"))
	if err != nil || idx < 0 {
		writeError(w, http.StatusBadRequest, "invalid chunk index")
		return
	}

	ctx := r.Context()
	rec, err := s.store.GetBlob(ctx, blobID)
	if err != nil {
		writeError(w, http.StatusNotFound, "blob not found")
		return
	}
	if rec.UploaderID != claims.UserID {
		writeError(w, http.StatusForbidden, "only the uploader can write chunks")
		return
	}
	if rec.Completed {
		writeError(w, http.StatusConflict, "blob upload is already finalized")
		return
	}

	chunkMB := s.cfg.Media.ChunkSizeMB
	if chunkMB <= 0 {
		chunkMB = 4
	}
	maxChunk := int64(chunkMB+2) * 1024 * 1024
	r.Body = http.MaxBytesReader(w, r.Body, maxChunk)

	written, sumHex, err := s.blobs.PutChunk(ctx, blobID, idx, r.Body)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"chunk_index": idx,
		"bytes":       written,
		"sha256":      sumHex,
	})
}

func (s *Server) handleCompleteBlob(w http.ResponseWriter, r *http.Request) {
	claims := getClaims(r)
	blobID := r.PathValue("blobId")
	ctx := r.Context()

	rec, err := s.store.GetBlob(ctx, blobID)
	if err != nil {
		writeError(w, http.StatusNotFound, "blob not found")
		return
	}
	if rec.UploaderID != claims.UserID {
		writeError(w, http.StatusForbidden, "only the uploader can finalize this blob")
		return
	}

	var req struct {
		ChunkCount   int    `json:"chunk_count"`
		TotalBytes   int64  `json:"total_bytes"`
		CipherSHA256 string `json:"cipher_sha256"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if req.ChunkCount <= 0 {
		req.ChunkCount = 1
	}

	if err := s.store.CompleteBlob(ctx, blobID, req.ChunkCount, req.TotalBytes, req.CipherSHA256); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"completed": true})
}

func (s *Server) handleGetBlobChunk(w http.ResponseWriter, r *http.Request) {
	if s.blobs == nil {
		writeError(w, http.StatusServiceUnavailable, "media blob store is disabled")
		return
	}
	claims := getClaims(r)
	blobID := r.PathValue("blobId")
	idx, err := strconv.Atoi(r.PathValue("index"))
	if err != nil || idx < 0 {
		writeError(w, http.StatusBadRequest, "invalid chunk index")
		return
	}

	ctx := r.Context()
	rec, err := s.store.GetBlob(ctx, blobID)
	if err != nil {
		writeError(w, http.StatusNotFound, "blob not found")
		return
	}
	ok, err := s.store.IsChannelMember(ctx, rec.ChannelID, claims.UserID)
	if err != nil || !ok {
		writeError(w, http.StatusForbidden, "not authorized for this channel")
		return
	}

	rc, err := s.blobs.GetChunk(ctx, blobID, idx)
	if err != nil {
		writeError(w, http.StatusNotFound, "chunk not found")
		return
	}
	defer rc.Close()

	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	_, _ = io.Copy(w, rc)
}

// --- Git Smart HTTP Endpoint (/git/<slug>.git/...) ---

func (s *Server) handleGitHTTP(w http.ResponseWriter, r *http.Request) {
	if s.forge == nil || !s.cfg.Git.Enabled {
		http.Error(w, "Git engine is disabled", http.StatusNotFound)
		return
	}

	trimmed := strings.TrimPrefix(r.URL.Path, "/")
	trimmed = strings.TrimPrefix(trimmed, "git/")
	gitIdx := strings.Index(trimmed, ".git/")
	if gitIdx <= 0 {
		http.NotFound(w, r)
		return
	}
	slug := strings.ToLower(trimmed[:gitIdx])
	subPath := trimmed[gitIdx+5:]

	ctx := r.Context()
	repo, err := s.store.GetRepositoryBySlug(ctx, slug)
	if err != nil {
		http.NotFound(w, r)
		return
	}

	isPush := subPath == "git-receive-pack" || r.URL.Query().Get("service") == "git-receive-pack"
	needAuth := isPush || repo.IsPrivate

	pushedBy := "anonymous"
	if needAuth {
		username, secret, ok := r.BasicAuth()
		if !ok {
			w.Header().Set("WWW-Authenticate", `Basic realm="DevBunker Git"`)
			http.Error(w, "Authentication required", http.StatusUnauthorized)
			return
		}
		if claims, err := s.tokens.Verify(secret); err == nil {
			u, uErr := s.store.GetUserByID(ctx, claims.UserID)
			if uErr != nil || u.Role == "revoked" {
				w.Header().Set("WWW-Authenticate", `Basic realm="DevBunker Git"`)
				http.Error(w, "Account revoked", http.StatusUnauthorized)
				return
			}
			pushedBy = u.Username
		} else {
			user, err := s.store.GetUserByUsername(ctx, username)
			if err != nil || user.Role == "revoked" {
				w.Header().Set("WWW-Authenticate", `Basic realm="DevBunker Git"`)
				http.Error(w, "Invalid credentials", http.StatusUnauthorized)
				return
			}
			validPw, err := auth.VerifyPassword(secret, user.PasswordHash)
			if err != nil || !validPw {
				w.Header().Set("WWW-Authenticate", `Basic realm="DevBunker Git"`)
				http.Error(w, "Invalid credentials", http.StatusUnauthorized)
				return
			}
			pushedBy = user.Username
		}
	}

	s.forge.ServeSmartHTTP(w, r, repo.Slug, subPath, pushedBy)
}

func (s *Server) notifyChannelMembers(ctx context.Context, channelID string, ev chat.Event) {
	devs, err := s.store.ListChannelDevices(ctx, channelID)
	if err != nil {
		return
	}
	seen := make(map[string]struct{}, len(devs))
	userIDs := make([]string, 0, len(devs))
	for _, d := range devs {
		if _, exists := seen[d.UserID]; !exists {
			seen[d.UserID] = struct{}{}
			userIDs = append(userIDs, d.UserID)
		}
	}
	s.hub.BroadcastUsers(userIDs, ev)
}

func (s *Server) handleWebSocket(w http.ResponseWriter, r *http.Request) {
	token := r.URL.Query().Get("token")
	if token == "" {
		writeError(w, http.StatusUnauthorized, "missing token query parameter")
		return
	}
	claims, err := s.tokens.Verify(token)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "invalid token")
		return
	}
	user, err := s.store.GetUserByID(r.Context(), claims.UserID)
	if err != nil || user.Role == "revoked" {
		writeError(w, http.StatusUnauthorized, "session revoked")
		return
	}

	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
	})
	if err != nil {
		log.Printf("websocket accept error: %v", err)
		return
	}
	defer ws.CloseNow()

	client := &chat.ClientConn{
		UserID:   claims.UserID,
		Username: claims.Username,
		DeviceID: claims.DeviceID,
		Send:     make(chan []byte, 64),
	}
	s.hub.Register(client)
	defer s.hub.Unregister(client)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	go func() {
		ticker := time.NewTicker(25 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case msg, ok := <-client.Send:
				if !ok {
					return
				}
				wCtx, wCancel := context.WithTimeout(ctx, 10*time.Second)
				err := ws.Write(wCtx, websocket.MessageText, msg)
				wCancel()
				if err != nil {
					cancel()
					return
				}
			case <-ticker.C:
				pCtx, pCancel := context.WithTimeout(ctx, 5*time.Second)
				_ = ws.Ping(pCtx)
				pCancel()
			}
		}
	}()

	for {
		_, _, err := ws.Read(ctx)
		if err != nil {
			break
		}
	}
	ws.Close(websocket.StatusNormalClosure, "bye")
}

func (s *Server) spaHandler() http.Handler {
	if s.webFS == nil {
		return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			_, _ = w.Write([]byte("DevBunker API node is running."))
		})
	}
	fileServer := http.FileServer(http.FS(s.webFS))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(r.URL.Path, "/")
		if p == "" {
			p = "index.html"
		}
		if _, err := fs.Stat(s.webFS, p); err == nil {
			fileServer.ServeHTTP(w, r)
			return
		}
		indexBytes, err := fs.ReadFile(s.webFS, "index.html")
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(indexBytes)
	})
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
