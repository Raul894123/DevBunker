package server

import (
	"context"
	"encoding/json"
	"errors"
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
	"github.com/Raul894123/DevBunker/internal/chat"
	"github.com/Raul894123/DevBunker/internal/config"
	"github.com/Raul894123/DevBunker/internal/storage"
)

var validSlugRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-_]{1,38}$`)

type contextKey string

const claimsKey contextKey = "claims"

type Server struct {
	cfg       config.Config
	store     storage.Store
	tokens    *auth.TokenManager
	hub       *chat.Hub
	webFS     fs.FS
	startedAt time.Time
}

func New(cfg config.Config, store storage.Store, tokens *auth.TokenManager, webFS fs.FS) *Server {
	return &Server{
		cfg:       cfg,
		store:     store,
		tokens:    tokens,
		hub:       chat.NewHub(),
		webFS:     webFS,
		startedAt: time.Now(),
	}
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	// Public node status & onboarding check
	mux.HandleFunc("GET /api/v1/node/status", s.handleNodeStatus)
	mux.HandleFunc("POST /api/v1/auth/register", s.handleRegister)
	mux.HandleFunc("POST /api/v1/auth/login", s.handleLogin)

	// Authenticated REST endpoints
	mux.HandleFunc("GET /api/v1/me", s.withAuth(s.handleMe))
	mux.HandleFunc("GET /api/v1/users", s.withAuth(s.handleListUsers))
	mux.HandleFunc("POST /api/v1/invites", s.withAuth(s.handleCreateInvite))
	mux.HandleFunc("GET /api/v1/invites", s.withAuth(s.handleListInvites))

	mux.HandleFunc("GET /api/v1/channels", s.withAuth(s.handleListChannels))
	mux.HandleFunc("POST /api/v1/channels", s.withAuth(s.handleCreateChannel))
	mux.HandleFunc("GET /api/v1/channels/{id}/devices", s.withAuth(s.handleListChannelDevices))
	mux.HandleFunc("GET /api/v1/channels/{id}/epoch-keys", s.withAuth(s.handleGetEpochKeys))
	mux.HandleFunc("POST /api/v1/channels/{id}/epoch-keys", s.withAuth(s.handleSaveEpochKeys))
	mux.HandleFunc("GET /api/v1/channels/{id}/messages", s.withAuth(s.handleListMessages))
	mux.HandleFunc("POST /api/v1/channels/{id}/messages", s.withAuth(s.handlePostMessage))

	// Real-time WebSocket E2EE relay
	mux.HandleFunc("GET /api/v1/ws", s.handleWebSocket)

	// Embedded Web UI (SPA fallback)
	mux.Handle("/", s.spaHandler())

	return s.securityHeaders(mux)
}

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		if s.cfg.Server.AirGapped {
			w.Header().Set("Content-Security-Policy",
				"default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self' data:;")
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
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)

	writeJSON(w, http.StatusOK, map[string]any{
		"name":                 "DevBunker",
		"version":              "0.1.0-mvp",
		"initialized":          userCount > 0,
		"user_count":           userCount,
		"encrypted_messages":   msgCount,
		"active_ws_sessions":   s.hub.ActiveConnections(),
		"online_user_ids":      s.hub.OnlineUserIDs(),
		"database_driver":      s.store.DriverName(),
		"media_driver":         s.cfg.Media.Driver,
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
		req.DeviceLabel = "Primary Browser"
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

	// Bootstrap default workspace channels when first owner initializes the bunker,
	// or auto-join default channels for newly invited teammates.
	if isFirstOwner {
		defaults := []struct {
			slug  string
			topic string
			kind  string
		}{
			{"general", "Encrypted team headquarters & daily standups", "team"},
			{"code-drops", "Code snippets, patches & unified diffs ready for Git", "repo"},
		}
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
		req.DeviceLabel = "Browser Session"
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

	// Add all existing bunker teammates so the team can collaborate immediately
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

	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true, // Local LAN / reverse proxy compatible; authenticated via HMAC token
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

	// Writer pump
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

	// Reader pump (keeps connection alive and detects disconnects)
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
		// SPA fallback to index.html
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
