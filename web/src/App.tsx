import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CIPHER_SUITE_ID,
  CodeAttachment,
  DecryptedPayload,
  StoredDeviceIdentity,
  cacheChannelKey,
  decryptAndVerifyMessage,
  encryptAndSignMessage,
  exportEncryptedKeyBackup,
  generateFreshEpochKey,
  getCachedChannelKey,
  getOrCreateDeviceIdentity,
  unwrapEpochKeyFromDevice,
  wrapEpochKeyForDevice,
} from './crypto/e2ee';

const TOKEN_STORAGE_KEY = 'devbunker.session_token.v1';

interface NodeStatus {
  name: string;
  version: string;
  initialized: boolean;
  user_count: number;
  encrypted_messages: number;
  database_driver: string;
  media_driver: string;
  air_gapped: boolean;
  registration_mode: string;
  memory_alloc_mb: number;
}

interface User {
  id: string;
  username: string;
  display_name: string;
  role: string;
}

interface DeviceRecord {
  id: string;
  user_id: string;
  username?: string;
  display_name?: string;
  label: string;
  identity_pub_key: string;
  exchange_pub_key: string;
  fingerprint: string;
}

interface Channel {
  id: string;
  slug: string;
  topic: string;
  kind: string;
  current_epoch: number;
  cipher_suite: string;
  member_count?: number;
}

interface WrappedEpochKeyRecord {
  channel_id: string;
  epoch: number;
  recipient_device_id: string;
  sender_device_id: string;
  sender_exchange_pub_key: string;
  wrapped_key_b64: string;
}

interface WireEncryptedMessage {
  seq_id: number;
  id: string;
  channel_id: string;
  sender_user_id: string;
  sender_username: string;
  sender_display_name: string;
  sender_device_id: string;
  epoch: number;
  cipher_suite: string;
  ciphertext_envelope: string;
  signature_b64: string;
  has_code_snippet: boolean;
  created_at: number;
}

interface ViewMessage {
  wire: WireEncryptedMessage;
  decrypted?: DecryptedPayload;
  signatureVerified: boolean;
  decryptError?: string;
}

const CODE_LANGUAGES = [
  'go',
  'typescript',
  'python',
  'csharp',
  'cpp',
  'rust',
  'sql',
  'diff',
  'bash',
  'json',
];

export default function App() {
  const [nodeStatus, setNodeStatus] = useState<NodeStatus | null>(null);
  const [identity, setIdentity] = useState<StoredDeviceIdentity | null>(null);
  const [token, setToken] = useState<string>(() => localStorage.getItem(TOKEN_STORAGE_KEY) || '');
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  // Auth form state
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Workspace state
  const [channels, setChannels] = useState<Channel[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string>('');
  const [channelDevices, setChannelDevices] = useState<DeviceRecord[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [messages, setMessages] = useState<ViewMessage[]>([]);
  const [expandedCipherIds, setExpandedCipherIds] = useState<Record<string, boolean>>({});

  // Composer state
  const [draftText, setDraftText] = useState('');
  const [attachCodeOpen, setAttachCodeOpen] = useState(false);
  const [codeFilename, setCodeFilename] = useState('patch.diff');
  const [codeLang, setCodeLang] = useState('diff');
  const [codeContent, setCodeContent] = useState('');
  const [sending, setSending] = useState(false);

  // Sidebar / Inspector actions
  const [newChannelOpen, setNewChannelOpen] = useState(false);
  const [newChannelSlug, setNewChannelSlug] = useState('');
  const [newChannelTopic, setNewChannelTopic] = useState('');
  const [newChannelKind, setNewChannelKind] = useState<'team' | 'repo'>('repo');
  const [latestInvite, setLatestInvite] = useState<string>('');
  const [backupPass, setBackupPass] = useState('');
  const [statusToast, setStatusToast] = useState('');

  const msgEndRef = useRef<HTMLDivElement | null>(null);
  const activeChannelRef = useRef<string>('');
  activeChannelRef.current = activeChannelId;

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) || null,
    [channels, activeChannelId]
  );

  const apiFetch = useCallback(
    async <T,>(url: string, init?: RequestInit): Promise<T> => {
      const headers = new Headers(init?.headers || {});
      headers.set('Content-Type', 'application/json');
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      const res = await fetch(url, { ...init, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
      }
      return data as T;
    },
    [token]
  );

  // Load node status & local WebCrypto device identity
  useEffect(() => {
    fetch('/api/v1/node/status')
      .then((r) => r.json())
      .then((st: NodeStatus) => {
        setNodeStatus(st);
        if (!st.initialized) {
          setAuthMode('register');
        }
      })
      .catch(() => {});

    if (window.crypto?.subtle) {
      getOrCreateDeviceIdentity().then(setIdentity).catch(() => {});
    }
  }, []);

  // Validate existing token if present
  useEffect(() => {
    if (!token) {
      setCurrentUser(null);
      return;
    }
    apiFetch<{ user: User }>('/api/v1/me')
      .then((res) => setCurrentUser(res.user))
      .catch(() => {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        setToken('');
        setCurrentUser(null);
      });
  }, [token, apiFetch]);

  // Ensure our device holds (or distributes) the E2EE AES-256-GCM key for a channel
  const ensureChannelEpochKey = useCallback(
    async (ch: Channel, devs: DeviceRecord[]): Promise<Uint8Array | null> => {
      if (!identity) return null;

      let rawKey = getCachedChannelKey(ch.id, ch.current_epoch);
      if (!rawKey) {
        const wrappedRes = await apiFetch<{ wrapped_keys: WrappedEpochKeyRecord[] }>(
          `/api/v1/channels/${ch.id}/epoch-keys`
        );
        const match = wrappedRes.wrapped_keys?.find((k) => k.epoch === ch.current_epoch);
        if (match) {
          rawKey = await unwrapEpochKeyFromDevice(
            match.wrapped_key_b64,
            identity,
            match.sender_exchange_pub_key,
            ch.id,
            ch.current_epoch
          );
          cacheChannelKey(ch.id, ch.current_epoch, rawKey);
        }
      }

      if (!rawKey && devs.length > 0) {
        // Bootstrap channel epoch #1 key and wrap it for every member device via ECDH + HKDF
        rawKey = generateFreshEpochKey();
        cacheChannelKey(ch.id, ch.current_epoch, rawKey);

        const wrappedBatch: WrappedEpochKeyRecord[] = [];
        for (const d of devs) {
          const wrappedB64 = await wrapEpochKeyForDevice(
            rawKey,
            identity,
            d.exchange_pub_key,
            ch.id,
            ch.current_epoch
          );
          wrappedBatch.push({
            channel_id: ch.id,
            epoch: ch.current_epoch,
            recipient_device_id: d.id,
            sender_device_id: identity.deviceId,
            sender_exchange_pub_key: identity.exchangePublicSpkiB64,
            wrapped_key_b64: wrappedB64,
          });
        }
        await apiFetch(`/api/v1/channels/${ch.id}/epoch-keys`, {
          method: 'POST',
          body: JSON.stringify({ wrapped_keys: wrappedBatch }),
        });
      }

      return rawKey;
    },
    [identity, apiFetch]
  );

  // Decrypt a batch of wire messages using the cached channel epoch key
  const decryptWireMessages = useCallback(
    async (
      wires: WireEncryptedMessage[],
      devs: DeviceRecord[],
      epochKey: Uint8Array | null
    ): Promise<ViewMessage[]> => {
      if (!epochKey) {
        return wires.map((wire) => ({
          wire,
          signatureVerified: false,
          decryptError: 'Waiting for channel epoch key...',
        }));
      }

      const devById = new Map(devs.map((d) => [d.id, d]));
      const out: ViewMessage[] = [];
      for (const wire of wires) {
        try {
          const senderDev = devById.get(wire.sender_device_id);
          const res = await decryptAndVerifyMessage(
            wire.ciphertext_envelope,
            wire.signature_b64,
            epochKey,
            wire.channel_id,
            wire.epoch,
            wire.sender_device_id,
            senderDev?.identity_pub_key
          );
          out.push({
            wire,
            decrypted: res.payload,
            signatureVerified: res.signatureVerified,
          });
        } catch {
          out.push({
            wire,
            signatureVerified: false,
            decryptError: 'Encrypted under a different key or epoch',
          });
        }
      }
      return out;
    },
    []
  );

  // Load workspace channels & users once authenticated
  const refreshWorkspace = useCallback(async () => {
    if (!currentUser) return;
    const [chRes, usrRes, stRes] = await Promise.all([
      apiFetch<{ channels: Channel[] }>('/api/v1/channels'),
      apiFetch<{ users: User[]; online_user_ids: string[] }>('/api/v1/users'),
      fetch('/api/v1/node/status').then((r) => r.json() as Promise<NodeStatus>),
    ]);
    const list = chRes.channels || [];
    setChannels(list);
    setUsers(usrRes.users || []);
    setOnlineUserIds(usrRes.online_user_ids || []);
    setNodeStatus(stRes);
    if (list.length > 0 && !activeChannelRef.current) {
      setActiveChannelId(list[0].id);
    }
  }, [currentUser, apiFetch]);

  useEffect(() => {
    if (currentUser) {
      refreshWorkspace().catch(() => {});
    }
  }, [currentUser, refreshWorkspace]);

  // Load devices, epoch keys, and encrypted messages when switching channels
  const loadActiveChannelHistory = useCallback(async () => {
    if (!activeChannel || !currentUser || !identity) return;
    const devRes = await apiFetch<{ devices: DeviceRecord[] }>(
      `/api/v1/channels/${activeChannel.id}/devices`
    );
    const devs = devRes.devices || [];
    setChannelDevices(devs);

    const epochKey = await ensureChannelEpochKey(activeChannel, devs);
    const msgRes = await apiFetch<{ messages: WireEncryptedMessage[] }>(
      `/api/v1/channels/${activeChannel.id}/messages`
    );
    const decrypted = await decryptWireMessages(
      msgRes.messages || [],
      devs,
      epochKey
    );
    setMessages(decrypted);
  }, [activeChannel, currentUser, identity, apiFetch, ensureChannelEpochKey, decryptWireMessages]);

  useEffect(() => {
    loadActiveChannelHistory().catch(() => {});
  }, [loadActiveChannelHistory]);

  // Scroll to bottom when new messages arrive
  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // Live WebSocket E2EE Relay subscription
  useEffect(() => {
    if (!token || !currentUser || !identity) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/api/v1/ws?token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(wsUrl);

    ws.onmessage = async (ev) => {
      try {
        const frame = JSON.parse(ev.data as string) as {
          type: string;
          channel_id?: string;
          payload: unknown;
        };

        if (frame.type === 'presence.sync') {
          setOnlineUserIds((frame.payload as string[]) || []);
          return;
        }

        if (frame.type === 'channel.new') {
          const newCh = frame.payload as Channel;
          setChannels((prev) => (prev.some((c) => c.id === newCh.id) ? prev : [...prev, newCh]));
          return;
        }

        if (frame.type === 'member.joined') {
          const info = frame.payload as { channel_id: string; device: DeviceRecord };
          // Share cached epoch key with newly joined teammate device automatically
          const rawKey = getCachedChannelKey(info.channel_id, 1);
          if (rawKey && info.device?.exchange_pub_key) {
            const wrapped = await wrapEpochKeyForDevice(
              rawKey,
              identity,
              info.device.exchange_pub_key,
              info.channel_id,
              1
            );
            await apiFetch(`/api/v1/channels/${info.channel_id}/epoch-keys`, {
              method: 'POST',
              body: JSON.stringify({
                wrapped_keys: [
                  {
                    channel_id: info.channel_id,
                    epoch: 1,
                    recipient_device_id: info.device.id,
                    sender_device_id: identity.deviceId,
                    sender_exchange_pub_key: identity.exchangePublicSpkiB64,
                    wrapped_key_b64: wrapped,
                  },
                ],
              }),
            });
          }
          refreshWorkspace().catch(() => {});
          if (info.channel_id === activeChannelRef.current) {
            loadActiveChannelHistory().catch(() => {});
          }
          return;
        }

        if (frame.type === 'epoch.key' && frame.channel_id === activeChannelRef.current) {
          loadActiveChannelHistory().catch(() => {});
          return;
        }

        if (frame.type === 'message.new' && frame.channel_id === activeChannelRef.current) {
          const wire = frame.payload as WireEncryptedMessage;
          const epochKey = getCachedChannelKey(wire.channel_id, wire.epoch);
          const devRes = await apiFetch<{ devices: DeviceRecord[] }>(
            `/api/v1/channels/${wire.channel_id}/devices`
          );
          const devs = devRes.devices || [];
          const [dec] = await decryptWireMessages(
            [wire],
            devs,
            epochKey
          );
          setMessages((prev) => (prev.some((m) => m.wire.id === wire.id) ? prev : [...prev, dec]));
        }
      } catch {
        // Ignore malformed frame
      }
    };

    return () => ws.close();
  }, [token, currentUser, identity, apiFetch, decryptWireMessages, loadActiveChannelHistory, refreshWorkspace]);

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    if (!identity) {
      setAuthError('WebCrypto API unavailable. Open via http://localhost or HTTPS.');
      return;
    }
    setAuthError('');
    setAuthBusy(true);
    try {
      const endpoint = authMode === 'register' ? '/api/v1/auth/register' : '/api/v1/auth/login';
      const res = await apiFetch<{ token: string; user: User }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          username,
          display_name: displayName || username,
          password,
          invite_code: inviteCode,
          device_id: identity.deviceId,
          device_label: navigator.platform || 'Web Client',
          identity_pub_key: identity.identityPublicSpkiB64,
          exchange_pub_key: identity.exchangePublicSpkiB64,
          fingerprint: identity.fingerprint,
        }),
      });
      localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
      setToken(res.token);
      setCurrentUser(res.user);
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSendMessage(e: FormEvent) {
    e.preventDefault();
    if (!activeChannel || !identity || sending) return;
    if (!draftText.trim() && (!attachCodeOpen || !codeContent.trim())) return;

    setSending(true);
    try {
      let epochKey = getCachedChannelKey(activeChannel.id, activeChannel.current_epoch);
      if (!epochKey) {
        epochKey = await ensureChannelEpochKey(activeChannel, channelDevices);
      }
      if (!epochKey) {
        throw new Error('Channel E2EE key is not initialized yet');
      }

      const codeObj: CodeAttachment | undefined =
        attachCodeOpen && codeContent.trim()
          ? {
              filename: codeFilename.trim() || 'snippet.txt',
              language: codeLang,
              content: codeContent,
            }
          : undefined;

      const payload: DecryptedPayload = {
        v: 1,
        text: draftText.trim(),
        code: codeObj,
        sentAt: Date.now(),
      };

      const { ciphertextEnvelope, signatureB64 } = await encryptAndSignMessage(
        payload,
        epochKey,
        activeChannel.id,
        activeChannel.current_epoch,
        identity
      );

      await apiFetch(`/api/v1/channels/${activeChannel.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          epoch: activeChannel.current_epoch,
          cipher_suite: CIPHER_SUITE_ID,
          ciphertext_envelope: ciphertextEnvelope,
          signature_b64: signatureB64,
          has_code_snippet: Boolean(codeObj),
        }),
      });

      setDraftText('');
      if (codeObj) {
        setCodeContent('');
        setAttachCodeOpen(false);
      }
    } catch (err) {
      setStatusToast(err instanceof Error ? err.message : 'Send failed');
    } finally {
      setSending(false);
    }
  }

  async function handleCreateChannel(e: FormEvent) {
    e.preventDefault();
    if (!newChannelSlug.trim()) return;
    try {
      const created = await apiFetch<Channel>('/api/v1/channels', {
        method: 'POST',
        body: JSON.stringify({
          slug: newChannelSlug.trim(),
          topic: newChannelTopic.trim(),
          kind: newChannelKind,
        }),
      });
      setChannels((prev) => (prev.some((c) => c.id === created.id) ? prev : [...prev, created]));
      setActiveChannelId(created.id);
      setNewChannelSlug('');
      setNewChannelTopic('');
      setNewChannelOpen(false);
    } catch (err) {
      setStatusToast(err instanceof Error ? err.message : 'Failed to create channel');
    }
  }

  async function handleGenerateInvite() {
    try {
      const inv = await apiFetch<{ code: string }>('/api/v1/invites', {
        method: 'POST',
        body: JSON.stringify({ max_uses: 10 }),
      });
      setLatestInvite(inv.code);
      await navigator.clipboard?.writeText(inv.code).catch(() => {});
      setStatusToast(`Invite ${inv.code} copied!`);
    } catch (err) {
      setStatusToast(err instanceof Error ? err.message : 'Could not create invite');
    }
  }

  async function handleDownloadBackup() {
    if (backupPass.length < 8) {
      setStatusToast('Enter at least 8 characters for backup passphrase');
      return;
    }
    const json = await exportEncryptedKeyBackup(backupPass);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `devbunker-keybackup-${currentUser?.username || 'device'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupPass('');
    setStatusToast('Encrypted E2EE key backup downloaded');
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken('');
    setCurrentUser(null);
    setMessages([]);
  }

  function renderCodeContent(code: CodeAttachment) {
    const lines = code.content.split('\n');
    const isDiff =
      code.language === 'diff' ||
      code.filename.endsWith('.diff') ||
      code.filename.endsWith('.patch');

    return (
      <div className="code-box">
        <div className="code-header">
          <span>
            {code.filename} ({code.language})
          </span>
          <div className="code-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => navigator.clipboard?.writeText(code.content)}
            >
              Copy
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                const blob = new Blob([code.content], { type: 'text/plain;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = code.filename;
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              Download
            </button>
          </div>
        </div>
        <pre className="code-pre">
          {lines.map((line, idx) => {
            if (isDiff && line.startsWith('+')) {
              return (
                <span key={idx} className="diff-add">
                  {line}
                </span>
              );
            }
            if (isDiff && line.startsWith('-')) {
              return (
                <span key={idx} className="diff-del">
                  {line}
                </span>
              );
            }
            return (
              <span key={idx}>
                {line}
                {'\n'}
              </span>
            );
          })}
        </pre>
      </div>
    );
  }

  // Render Auth / Onboarding Screen
  if (!currentUser) {
    const isFirstSetup = nodeStatus && !nodeStatus.initialized;
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <div className="brand-row">
            <div className="brand-title">
              Dev<span>Bunker</span>
            </div>
            <span className="pill-emerald">ZERO TELEMETRY</span>
          </div>
          <p className="auth-sub">
            {isFirstSetup
              ? 'First-run setup: create the Owner account to initialize your local encrypted bunker.'
              : 'Self-hosted End-to-End Encrypted team messenger & code workspace.'}
          </p>

          {!isFirstSetup && (
            <div className="tab-switch">
              <button
                type="button"
                className={`tab-btn ${authMode === 'login' ? 'active' : ''}`}
                onClick={() => setAuthMode('login')}
              >
                Sign In
              </button>
              <button
                type="button"
                className={`tab-btn ${authMode === 'register' ? 'active' : ''}`}
                onClick={() => setAuthMode('register')}
              >
                Join Bunker
              </button>
            </div>
          )}

          {authError && <div className="error-box">{authError}</div>}

          <form onSubmit={handleAuthSubmit}>
            <div className="field">
              <label>Username</label>
              <input
                className="input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="raul"
                required
              />
            </div>

            {authMode === 'register' && (
              <div className="field">
                <label>Display Name</label>
                <input
                  className="input"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Raul (Founder)"
                />
              </div>
            )}

            <div className="field">
              <label>Password (hashed with Argon2id)</label>
              <input
                type="password"
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                required
              />
            </div>

            {authMode === 'register' && !isFirstSetup && nodeStatus?.registration_mode === 'invite_only' && (
              <div className="field">
                <label>Team Invite Code</label>
                <input
                  className="input"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="BUNKER-XXXXXXXX"
                  required
                />
              </div>
            )}

            <button type="submit" className="btn-primary" disabled={authBusy}>
              {authBusy
                ? 'Establishing E2EE Keys...'
                : isFirstSetup
                ? 'Initialize Bunker & Generate Keys'
                : authMode === 'login'
                ? 'Unlock Workspace'
                : 'Register Device & Join'}
            </button>
          </form>

          {identity && (
            <div style={{ marginTop: 18 }}>
              <div style={{ fontSize: 11, color: '#64748b' }}>
                Local Device Public Key Fingerprint (SHA-256):
              </div>
              <div className="fp-box">{identity.fingerprint}</div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Render 3-Pane Sovereign Workspace
  return (
    <div className="workspace">
      {/* Left Sidebar */}
      <aside className="sidebar">
        <div className="sidebar-header">
          <div className="brand-row">
            <div className="brand-title" style={{ fontSize: 21 }}>
              Dev<span>Bunker</span>
            </div>
            <span className="pill-emerald">{nodeStatus?.database_driver || 'sqlite'}</span>
          </div>
          <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 4 }}>
            100% Local | Air-Gap Ready
          </div>
        </div>

        <div className="sidebar-section">
          <div className="section-label">
            <span>Encrypted Channels</span>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '2px 8px' }}
              onClick={() => setNewChannelOpen((v) => !v)}
            >
              + New
            </button>
          </div>

          {newChannelOpen && (
            <form onSubmit={handleCreateChannel} className="info-card" style={{ marginBottom: 10 }}>
              <div className="field" style={{ marginBottom: 8 }}>
                <input
                  className="input"
                  placeholder="channel-slug"
                  value={newChannelSlug}
                  onChange={(e) => setNewChannelSlug(e.target.value)}
                  required
                />
              </div>
              <div className="field" style={{ marginBottom: 8 }}>
                <input
                  className="input"
                  placeholder="Topic or linked repo"
                  value={newChannelTopic}
                  onChange={(e) => setNewChannelTopic(e.target.value)}
                />
              </div>
              <div className="field" style={{ marginBottom: 8 }}>
                <select
                  className="input"
                  value={newChannelKind}
                  onChange={(e) => setNewChannelKind(e.target.value as 'team' | 'repo')}
                >
                  <option value="repo">Code / Repo Channel</option>
                  <option value="team">Team Channel</option>
                </select>
              </div>
              <button type="submit" className="btn-primary" style={{ padding: '7px 10px' }}>
                Create E2EE Room
              </button>
            </form>
          )}

          {channels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              className={`ch-item ${ch.id === activeChannelId ? 'active' : ''}`}
              onClick={() => setActiveChannelId(ch.id)}
            >
              <span>
                {ch.kind === 'repo' ? 'repo/' : '# '}
                {ch.slug}
              </span>
              <span className="e2e-mini">E2EE</span>
            </button>
          ))}
        </div>

        <div className="sidebar-section">
          <div className="section-label">
            <span>Team ({users.length})</span>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '2px 8px' }}
              onClick={handleGenerateInvite}
            >
              + Invite
            </button>
          </div>

          {latestInvite && (
            <div className="fp-box" style={{ marginBottom: 8 }}>
              Invite: <strong>{latestInvite}</strong>
            </div>
          )}

          {users.map((u) => {
            const isOnline = onlineUserIds.includes(u.id);
            return (
              <div key={u.id} className="user-row">
                <span className={`dot ${isOnline ? 'online' : ''}`} />
                <span>
                  {u.display_name} <small style={{ color: '#64748b' }}>@{u.username}</small>
                </span>
              </div>
            );
          })}
        </div>

        <div className="sidebar-footer">
          <div>
            <strong>@{currentUser.username}</strong>
            <div style={{ fontSize: 11, color: '#64748b' }}>Role: {currentUser.role}</div>
          </div>
          <button type="button" className="btn-secondary" onClick={handleLogout}>
            Lock
          </button>
        </div>
      </aside>

      {/* Center Encrypted Code-Native Messenger */}
      <main className="chat-pane">
        <header className="chat-header">
          <div className="chat-title-group">
            <h2>
              {activeChannel ? `#${activeChannel.slug}` : 'Select a channel'}
            </h2>
            <div className="chat-topic">
              {activeChannel?.topic || 'End-to-End Encrypted engineering channel'}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {statusToast && (
              <span style={{ fontSize: 12, color: '#6ee7b7' }}>{statusToast}</span>
            )}
            <span className="pill-emerald">
              Epoch #{activeChannel?.current_epoch || 1} | AES-256-GCM
            </span>
          </div>
        </header>

        <section className="msg-list">
          {messages.length === 0 && (
            <div className="info-card" style={{ maxWidth: 560, margin: 'auto', textAlign: 'center' }}>
              <h3>Zero-Knowledge E2EE Channel Ready</h3>
              <p style={{ fontSize: 13.5, color: '#94a3b8', lineHeight: 1.55 }}>
                Messages and code snippets in <strong>#{activeChannel?.slug}</strong> are encrypted
                on your device before transmission. The DevBunker server stores only authenticated
                ciphertext envelopes.
              </p>
            </div>
          )}

          {messages.map((item) => {
            const showRaw = Boolean(expandedCipherIds[item.wire.id]);
            const timeStr = new Date(item.wire.created_at).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });

            return (
              <article key={item.wire.id} className="msg-card">
                <div className="msg-meta">
                  <span className="msg-author">
                    {item.wire.sender_display_name} (@{item.wire.sender_username})
                  </span>
                  <div className="msg-badges">
                    <span>#{item.wire.seq_id}</span>
                    <span>{timeStr}</span>
                    {item.signatureVerified && (
                      <span className="verified-tag">[Signed & Verified]</span>
                    )}
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: '2px 7px', fontSize: 10.5 }}
                      onClick={() =>
                        setExpandedCipherIds((prev) => ({
                          ...prev,
                          [item.wire.id]: !prev[item.wire.id],
                        }))
                      }
                    >
                      {showRaw ? 'Hide Ciphertext' : 'Inspect Ciphertext'}
                    </button>
                  </div>
                </div>

                {item.decryptError ? (
                  <div style={{ fontSize: 13, color: '#fca5a5' }}>{item.decryptError}</div>
                ) : (
                  <>
                    {item.decrypted?.text && (
                      <div className="msg-text">{item.decrypted.text}</div>
                    )}
                    {item.decrypted?.code && renderCodeContent(item.decrypted.code)}
                  </>
                )}

                {showRaw && (
                  <div className="raw-envelope">
                    <div>
                      <strong>Server DB Ciphertext (AES-256-GCM):</strong>{' '}
                      {item.wire.ciphertext_envelope}
                    </div>
                    <div style={{ marginTop: 4 }}>
                      <strong>Device Signature (ECDSA-SHA256):</strong> {item.wire.signature_b64}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
          <div ref={msgEndRef} />
        </section>

        <form className="composer" onSubmit={handleSendMessage}>
          {attachCodeOpen && (
            <div className="snippet-editor">
              <div className="snippet-bar">
                <input
                  className="input"
                  style={{ maxWidth: 220, padding: '6px 9px', fontSize: 12.5 }}
                  value={codeFilename}
                  onChange={(e) => setCodeFilename(e.target.value)}
                  placeholder="internal/storage/sqlite.go"
                />
                <select
                  className="input"
                  style={{ maxWidth: 140, padding: '6px 9px', fontSize: 12.5 }}
                  value={codeLang}
                  onChange={(e) => setCodeLang(e.target.value)}
                >
                  {CODE_LANGUAGES.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setAttachCodeOpen(false)}
                >
                  Remove Snippet
                </button>
              </div>
              <textarea
                className="code-textarea"
                placeholder="Paste code or unified diff (+ / - lines)..."
                value={codeContent}
                onChange={(e) => setCodeContent(e.target.value)}
              />
            </div>
          )}

          <div className="composer-row">
            <button
              type="button"
              className="btn-secondary"
              style={{ height: 44 }}
              onClick={() => setAttachCodeOpen((v) => !v)}
            >
              {attachCodeOpen ? 'Hide Code' : '+ Code / Diff'}
            </button>
            <textarea
              className="msg-textarea"
              placeholder={`Send E2EE message to #${activeChannel?.slug || 'channel'} (Enter to send, Shift+Enter for newline)...`}
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSendMessage(e as unknown as FormEvent);
                }
              }}
            />
            <button
              type="submit"
              className="btn-primary"
              style={{ width: 'auto', height: 44, padding: '0 20px' }}
              disabled={sending}
            >
              {sending ? 'Encrypting...' : 'Send E2EE'}
            </button>
          </div>
        </form>
      </main>

      {/* Right Crypto & Node Inspector */}
      <aside className="inspector-pane">
        <div className="info-card">
          <h3>Bunker Node Status</h3>
          <div className="kv-row">
            <span>Version</span>
            <span>{nodeStatus?.version || '0.1.0-mvp'}</span>
          </div>
          <div className="kv-row">
            <span>DB Engine</span>
            <span style={{ color: '#6ee7b7' }}>{nodeStatus?.database_driver}</span>
          </div>
          <div className="kv-row">
            <span>Media Store</span>
            <span>{nodeStatus?.media_driver}</span>
          </div>
          <div className="kv-row">
            <span>Ciphertexts</span>
            <span>{nodeStatus?.encrypted_messages ?? 0}</span>
          </div>
          <div className="kv-row">
            <span>Server RAM</span>
            <span>{(nodeStatus?.memory_alloc_mb ?? 0).toFixed(1)} MB</span>
          </div>
          <div className="kv-row">
            <span>Telemetry</span>
            <span style={{ color: '#fcd34d' }}>0 KB (Disabled)</span>
          </div>
        </div>

        <div className="info-card">
          <h3>Verified Channel Devices ({channelDevices.length})</h3>
          {channelDevices.map((d) => (
            <div key={d.id} style={{ marginBottom: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 600 }}>
                @{d.username || 'member'} <small style={{ color: '#64748b' }}>({d.label})</small>
              </div>
              <div className="fp-box">{d.fingerprint}</div>
            </div>
          ))}
        </div>

        <div className="info-card">
          <h3>Encrypted Key Backup</h3>
          <p style={{ fontSize: 12, color: '#94a3b8', marginBottom: 8, lineHeight: 1.45 }}>
            Export your local E2EE keys encrypted with PBKDF2-SHA256 + AES-256-GCM.
          </p>
          <input
            type="password"
            className="input"
            style={{ marginBottom: 8, fontSize: 12.5 }}
            placeholder="Backup passphrase (8+ chars)"
            value={backupPass}
            onChange={(e) => setBackupPass(e.target.value)}
          />
          <button type="button" className="btn-secondary" style={{ width: '100%' }} onClick={handleDownloadBackup}>
            Export Recovery Kit
          </button>
        </div>
      </aside>
    </div>
  );
}
