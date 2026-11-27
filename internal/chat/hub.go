package chat

import (
	"encoding/json"
	"sync"
)

// Event represents a real-time WebSocket frame pushed to connected clients.
type Event struct {
	Type    string `json:"type"` // "message.new", "channel.new", "member.joined", "epoch.key", "presence.sync"
	Channel string `json:"channel_id,omitempty"`
	Payload any    `json:"payload"`
}

// ClientConn wraps a single authenticated WebSocket subscriber.
type ClientConn struct {
	UserID   string
	Username string
	DeviceID string
	Send     chan []byte
}

// Hub fans out opaque E2EE envelopes and membership events in memory with O(1) lookup.
type Hub struct {
	mu      sync.RWMutex
	clients map[*ClientConn]struct{}
	byUser  map[string]map[*ClientConn]struct{}
}

func NewHub() *Hub {
	return &Hub{
		clients: make(map[*ClientConn]struct{}),
		byUser:  make(map[string]map[*ClientConn]struct{}),
	}
}

func (h *Hub) Register(c *ClientConn) {
	h.mu.Lock()
	h.clients[c] = struct{}{}
	if h.byUser[c.UserID] == nil {
		h.byUser[c.UserID] = make(map[*ClientConn]struct{})
	}
	h.byUser[c.UserID][c] = struct{}{}
	online := h.onlineUsersLocked()
	h.mu.Unlock()

	h.BroadcastAll(Event{
		Type:    "presence.sync",
		Payload: online,
	})
}

func (h *Hub) Unregister(c *ClientConn) {
	h.mu.Lock()
	if _, ok := h.clients[c]; !ok {
		h.mu.Unlock()
		return
	}
	delete(h.clients, c)
	if set, ok := h.byUser[c.UserID]; ok {
		delete(set, c)
		if len(set) == 0 {
			delete(h.byUser, c.UserID)
		}
	}
	close(c.Send)
	online := h.onlineUsersLocked()
	h.mu.Unlock()

	h.BroadcastAll(Event{
		Type:    "presence.sync",
		Payload: online,
	})
}

func (h *Hub) OnlineUserIDs() []string {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.onlineUsersLocked()
}

func (h *Hub) ActiveConnections() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.clients)
}

func (h *Hub) onlineUsersLocked() []string {
	out := make([]string, 0, len(h.byUser))
	for uid := range h.byUser {
		out = append(out, uid)
	}
	return out
}

// BroadcastUsers delivers an event strictly to online devices belonging to userIDs.
func (h *Hub) BroadcastUsers(userIDs []string, ev Event) {
	raw, err := json.Marshal(ev)
	if err != nil {
		return
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, uid := range userIDs {
		for conn := range h.byUser[uid] {
			select {
			case conn.Send <- raw:
			default:
			}
		}
	}
}

// BroadcastAll pushes a server-wide notification (e.g. presence or public team channel created).
func (h *Hub) BroadcastAll(ev Event) {
	raw, err := json.Marshal(ev)
	if err != nil {
		return
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	for conn := range h.clients {
		select {
		case conn.Send <- raw:
		default:
		}
	}
}

// DisconnectUser forcibly closes all active WebSocket connections for a revoked user.
func (h *Hub) DisconnectUser(userID string) {
	h.mu.Lock()
	conns, ok := h.byUser[userID]
	if ok {
		delete(h.byUser, userID)
		for conn := range conns {
			delete(h.clients, conn)
			close(conn.Send)
		}
	}
	online := h.onlineUsersLocked()
	h.mu.Unlock()

	if ok {
		h.BroadcastAll(Event{
			Type:    "presence.sync",
			Payload: online,
		})
	}
}
