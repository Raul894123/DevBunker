import { ClipboardEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DesktopState } from './desktop';
import {
  LANG_STORAGE_KEY,
  LangCode,
  SUPPORTED_LANGUAGES,
  TRANSLATIONS,
  Translations,
  detectInitialLang,
  normalizeLang,
} from './i18n';
import {
  CIPHER_SUITE_ID,
  CodeAttachment,
  DecryptedPayload,
  GitSyncAttachment,
  MediaAttachment,
  PullRequestAttachment,
  ReplyReference,
  StoredDeviceIdentity,
  base64ToBytes,
  bytesToBase64,
  cacheChannelKey,
  decryptAndVerifyMessage,
  decryptMediaChunk,
  encryptAndSignMessage,
  encryptMediaChunk,
  exportEncryptedKeyBackup,
  generateFreshEpochKey,
  generateRandomBytes,
  getAllCachedChannelKeys,
  getCachedChannelKey,
  getOrCreateDeviceIdentity,
  importEncryptedKeyBackup,
  sha256Hex,
  unwrapEpochKeyFromDevice,
  wrapEpochKeyForDevice,
} from './crypto/e2ee';

const TOKEN_STORAGE_KEY = 'devbunker.session_token.v1';

interface NodeStatus {
  name: string;
  version: string;
  initialized: boolean;
  user_count: number;
  repo_count: number;
  encrypted_messages: number;
  database_driver: string;
  media_driver: string;
  git_ssh_port: number;
  air_gapped: boolean;
  registration_mode: string;
  memory_alloc_mb: number;
  uptime_seconds: number;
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

interface BranchInfo {
  name: string;
  short_sha: string;
  updated_at: number;
}

interface CommitInfo {
  sha: string;
  short_sha: string;
  branch?: string;
  author_name: string;
  author_email: string;
  timestamp: number;
  subject: string;
  body?: string;
  patch?: string;
}

interface RepoRecord {
  id: string;
  slug: string;
  description: string;
  default_branch: string;
  linked_channel_id: string;
  is_private: boolean;
  http_clone_url: string;
  ssh_clone_url: string;
  branches: BranchInfo[];
  head_commit?: CommitInfo;
}

interface TreeEntry {
  name: string;
  path: string;
  type: 'tree' | 'blob';
  mode: string;
  size: number;
}

interface SSHKeyRecord {
  id: string;
  title: string;
  public_key: string;
  fingerprint: string;
  created_at: number;
}

interface PullRequestRecord {
  id: string;
  number: number;
  repo_slug: string;
  title: string;
  description: string;
  source_branch: string;
  target_branch: string;
  status: 'open' | 'merged' | 'closed';
  author_user_id: string;
  author_username?: string;
  merge_sha?: string;
  created_at: number;
  updated_at: number;
  merged_at?: number;
}

interface BranchDiffResult {
  source_branch: string;
  target_branch: string;
  ahead_count: number;
  stat: string;
  patch: string;
  commits: CommitInfo[];
}

interface PullRequestDetailResponse {
  pull: PullRequestRecord;
  diff?: BranchDiffResult;
  merge_commit?: CommitInfo;
}

interface CommandItem {
  id: string;
  group: string;
  title: string;
  meta: string;
  run: () => void;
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

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function stripImageExif(file: Blob): Promise<{ blob: Blob; width: number; height: number }> {
  try {
    const bmp = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bmp.close();
      return { blob: file, width: 0, height: 0 };
    }
    ctx.drawImage(bmp, 0, 0);
    const width = bmp.width;
    const height = bmp.height;
    bmp.close();

    const targetType = file.type === 'image/png' ? 'image/png' : 'image/webp';
    const clean = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, targetType, 0.92)
    );
    if (clean) {
      return { blob: clean, width, height };
    }
    return { blob: file, width, height };
  } catch {
    return { blob: file, width: 0, height: 0 };
  }
}

function resampleWaveform(samples: number[], targetCount = 40): number[] {
  if (samples.length === 0) {
    return Array.from({ length: targetCount }, (_, i) => 18 + ((i * 19) % 42));
  }
  const out: number[] = [];
  for (let i = 0; i < targetCount; i++) {
    const idx = Math.min(samples.length - 1, Math.floor((i / targetCount) * samples.length));
    out.push(Math.max(10, Math.min(100, samples[idx])));
  }
  return out;
}

interface MediaCardProps {
  media: MediaAttachment;
  t: Translations;
  loadUrl: (m: MediaAttachment) => Promise<string>;
  onZoomImage: (url: string) => void;
}

function MediaAttachmentView({ media, t, loadUrl, onZoomImage }: MediaCardProps) {
  const [url, setUrl] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  // Voice playback state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [totalSec, setTotalSec] = useState(media.durationSec || 0);
  const [rate, setRate] = useState<1 | 1.5 | 2>(1);

  const autoLoad =
    media.kind === 'voice' ||
    media.kind === 'image' ||
    (media.kind === 'video' && media.sizeBytes <= 16 * 1024 * 1024);

  const triggerDecrypt = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const u = await loadUrl(media);
      setUrl(u);
      return u;
    } catch (e) {
      setErr(e instanceof Error ? e.message : t.decryptFailed);
      return '';
    } finally {
      setLoading(false);
    }
  }, [media, loadUrl, t.decryptFailed]);

  useEffect(() => {
    if (autoLoad && !url && !loading && !err) {
      void triggerDecrypt();
    }
  }, [autoLoad, url, loading, err, triggerDecrypt]);

  useEffect(() => {
    const a = audioRef.current;
    if (a) a.playbackRate = rate;
  }, [rate, url]);

  function downloadPlain() {
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = media.filename;
    a.click();
  }

  if (media.kind === 'voice') {
    const bars = media.waveform && media.waveform.length > 0 ? media.waveform : resampleWaveform([], 40);
    const progress = totalSec > 0 ? Math.min(1, currentSec / totalSec) : 0;
    const playedIdx = Math.floor(progress * bars.length);

    return (
      <div className="voice-frame">
        {url && (
          <audio
            ref={audioRef}
            src={url}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setTotalSec(d);
            }}
            onTimeUpdate={(e) => setCurrentSec(e.currentTarget.currentTime)}
            onEnded={() => {
              setPlaying(false);
              setCurrentSec(0);
            }}
          />
        )}
        <button
          type="button"
          className="btn btn-tactical"
          style={{ width: 64 }}
          disabled={loading}
          onClick={async () => {
            if (!url) {
              await triggerDecrypt();
              return;
            }
            const a = audioRef.current;
            if (!a) return;
            if (playing) {
              a.pause();
              setPlaying(false);
            } else {
              await a.play();
              setPlaying(true);
            }
          }}
        >
          {loading ? '...' : playing ? t.pause : t.play}
        </button>

        <div
          className="wave-bars"
          onClick={(e) => {
            const a = audioRef.current;
            if (!a || totalSec <= 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            a.currentTime = ratio * totalSec;
            setCurrentSec(a.currentTime);
          }}
        >
          {bars.map((h, i) => (
            <div
              key={i}
              className={`wave-bar ${i <= playedIdx && (playing || currentSec > 0) ? 'played' : ''}`}
              style={{ height: `${Math.max(16, h)}%` }}
            />
          ))}
        </div>

        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: '#9e9ea9', minWidth: 44 }}>
          {playing || currentSec > 0 ? formatDuration(currentSec) : formatDuration(totalSec)}
        </span>

        <button
          type="button"
          className="btn"
          style={{ padding: '3px 6px', fontSize: 10 }}
          onClick={() => setRate((r) => (r === 1 ? 1.5 : r === 1.5 ? 2 : 1))}
        >
          {rate}X
        </button>

        {err && <span style={{ color: '#f87171', fontSize: 10.5 }}>{err}</span>}
      </div>
    );
  }

  return (
    <div className="media-frame">
      <div className="media-bar">
        <span>
          <strong>{media.filename}</strong>{' '}
          <span style={{ color: '#62626d' }}>
            [{t.mediaKindLabel(media.kind)} | {formatBytes(media.sizeBytes)} | E2EE]
          </span>
        </span>
        <div style={{ display: 'flex', gap: 6 }}>
          {!url && (
            <button
              type="button"
              className="btn btn-tactical"
              style={{ padding: '2px 8px', fontSize: 10 }}
              disabled={loading}
              onClick={() => void triggerDecrypt()}
            >
              {loading ? t.decrypting : t.decryptAndStream}
            </button>
          )}
          {url && (
            <button
              type="button"
              className="btn"
              style={{ padding: '2px 8px', fontSize: 10 }}
              onClick={downloadPlain}
            >
              {t.save}
            </button>
          )}
        </div>
      </div>

      {err && (
        <div style={{ padding: 10, fontFamily: 'var(--font-mono)', fontSize: 11, color: '#f87171' }}>
          {t.decryptErrPrefix} {err}
        </div>
      )}

      {!url && loading && (
        <div style={{ padding: 14, fontFamily: 'var(--font-mono)', fontSize: 11.5, color: '#4ade80' }}>
          {t.decryptingChunks(media.chunkCount)}
        </div>
      )}

      {url && media.kind === 'image' && (
        <img
          src={url}
          alt={media.filename}
          className="media-img"
          onClick={() => onZoomImage(url)}
        />
      )}

      {url && media.kind === 'video' && (
        <video src={url} controls preload="metadata" className="media-video" />
      )}

      {url && media.kind === 'file' && (
        <div style={{ padding: '10px 12px', fontFamily: 'var(--font-mono)', fontSize: 11.5, color: '#9e9ea9' }}>
          {t.attachmentVerified(media.cipherSha256.slice(0, 16))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [lang, setLang] = useState<LangCode>(() => detectInitialLang());
  const t = TRANSLATIONS[lang];

  const [nodeStatus, setNodeStatus] = useState<NodeStatus | null>(null);
  const [identity, setIdentity] = useState<StoredDeviceIdentity | null>(null);
  const [token, setToken] = useState<string>(() => localStorage.getItem(TOKEN_STORAGE_KEY) || '');
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<'messenger' | 'forge' | 'access'>('messenger');

  // Auth Gate
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Messenger State
  const [channels, setChannels] = useState<Channel[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string>('');
  const [channelDevices, setChannelDevices] = useState<DeviceRecord[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [messages, setMessages] = useState<ViewMessage[]>([]);
  const [expandedCipherIds, setExpandedCipherIds] = useState<Record<string, boolean>>({});

  // Push-from-Chat Drawer State
  const [pushDrawerMsgId, setPushDrawerMsgId] = useState<string>('');
  const [pushRepoSlug, setPushRepoSlug] = useState<string>('');
  const [pushBranch, setPushBranch] = useState<string>('main');
  const [pushFilePath, setPushFilePath] = useState<string>('');
  const [pushMode, setPushMode] = useState<'file' | 'patch'>('file');
  const [pushCommitMsg, setPushCommitMsg] = useState<string>('');
  const [pushBusy, setPushBusy] = useState(false);

  // Composer
  const [draftText, setDraftText] = useState('');
  const [attachCodeOpen, setAttachCodeOpen] = useState(false);
  const [codeFilename, setCodeFilename] = useState('pkg/engine/handler.go');
  const [codeLang, setCodeLang] = useState('go');
  const [codeContent, setCodeContent] = useState('');
  const [sending, setSending] = useState(false);

  // Channels & Invites
  const [newChannelOpen, setNewChannelOpen] = useState(false);
  const [newChannelSlug, setNewChannelSlug] = useState('');
  const [newChannelTopic, setNewChannelTopic] = useState('');
  const [newChannelKind, setNewChannelKind] = useState<'team' | 'repo'>('repo');
  const [latestInvite, setLatestInvite] = useState<string>('');

  // Git Forge State
  const [repos, setRepos] = useState<RepoRecord[]>([]);
  const [activeRepoSlug, setActiveRepoSlug] = useState<string>('');
  const [forgeSubView, setForgeSubView] = useState<'tree' | 'commits' | 'pulls' | 'newfile'>('tree');
  const [activeRef, setActiveRef] = useState<string>('main');
  const [treePath, setTreePath] = useState<string>('');
  const [treeEntries, setTreeEntries] = useState<TreeEntry[]>([]);
  const [viewingBlob, setViewingBlob] = useState<{ path: string; content: string } | null>(null);
  const [repoCommits, setRepoCommits] = useState<CommitInfo[]>([]);
  const [selectedCommit, setSelectedCommit] = useState<CommitInfo | null>(null);
  const [repoPulls, setRepoPulls] = useState<PullRequestRecord[]>([]);
  const [selectedPrDetail, setSelectedPrDetail] = useState<PullRequestDetailResponse | null>(null);
  const [newPrOpen, setNewPrOpen] = useState(false);
  const [newPrTitle, setNewPrTitle] = useState('');
  const [newPrDesc, setNewPrDesc] = useState('');
  const [newPrSource, setNewPrSource] = useState('');
  const [newPrTarget, setNewPrTarget] = useState('main');
  const [prBusy, setPrBusy] = useState(false);
  const [newRepoOpen, setNewRepoOpen] = useState(false);
  const [newRepoSlug, setNewRepoSlug] = useState('');
  const [newRepoDesc, setNewRepoDesc] = useState('');
  const [webCommitPath, setWebCommitPath] = useState('README.md');
  const [webCommitContent, setWebCommitContent] = useState('# Project\n');
  const [webCommitMsg, setWebCommitMsg] = useState('docs: initialize repository');

  // Access & SSH State
  const [sshKeys, setSshKeys] = useState<SSHKeyRecord[]>([]);
  const [newSshTitle, setNewSshTitle] = useState('');
  const [newSshPub, setNewSshPub] = useState('');
  const [backupPass, setBackupPass] = useState('');
  const [vaultImportJson, setVaultImportJson] = useState('');
  const [vaultImportName, setVaultImportName] = useState('');
  const [vaultImportPass, setVaultImportPass] = useState('');
  const [vaultImportBusy, setVaultImportBusy] = useState(false);
  const [authVaultOpen, setAuthVaultOpen] = useState(false);
  const [rotatingEpoch, setRotatingEpoch] = useState(false);
  const [replyTarget, setReplyTarget] = useState<ReplyReference | null>(null);
  const [highlightMsgId, setHighlightMsgId] = useState('');
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [cmdSelectedIdx, setCmdSelectedIdx] = useState(0);
  const [sysNotice, setSysNotice] = useState(() => TRANSLATIONS[detectInitialLang()].statusReady);

  // Desktop Electron Host State
  const desktop = window.devbunkerDesktop;
  const [desktopState, setDesktopState] = useState<DesktopState | null>(null);
  const [desktopModalOpen, setDesktopModalOpen] = useState(false);
  const [remoteUrlInput, setRemoteUrlInput] = useState('');
  const [desktopBusy, setDesktopBusy] = useState(false);
  const [desktopError, setDesktopError] = useState('');

  // Phase 3 Media Upload & Voice Recorder State
  const [uploadStatus, setUploadStatus] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState('');
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recBars, setRecBars] = useState<number[]>(() => Array(40).fill(18));

  const msgEndRef = useRef<HTMLDivElement | null>(null);
  const activeChannelRef = useRef<string>('');
  activeChannelRef.current = activeChannelId;
  const channelsRef = useRef<Channel[]>([]);
  channelsRef.current = channels;
  const vaultFileInputRef = useRef<HTMLInputElement | null>(null);
  const cmdInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaUrlCacheRef = useRef<Map<string, string>>(new Map());
  const mediaInFlightRef = useRef<Map<string, Promise<string>>>(new Map());
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const recTimerRef = useRef<number | null>(null);
  const recStartRef = useRef<number>(0);
  const recSamplesRef = useRef<number[]>([]);
  const recSendIntentRef = useRef<boolean>(false);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) || null,
    [channels, activeChannelId]
  );

  const activeRepo = useMemo(
    () => repos.find((r) => r.slug === activeRepoSlug) || null,
    [repos, activeRepoSlug]
  );

  const linkedRepoForChannel = useMemo(
    () =>
      activeChannel
        ? repos.find(
            (r) => r.linked_channel_id === activeChannel.id || r.slug === activeChannel.slug
          ) || null
        : null,
    [repos, activeChannel]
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

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const changeLanguage = useCallback(
    (next: LangCode) => {
      setLang(next);
      setSysNotice(TRANSLATIONS[next].statusReady);
      try {
        localStorage.setItem(LANG_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors
      }
      if (desktop) {
        void desktop
          .setLanguage(next)
          .then((st) => setDesktopState(st))
          .catch(() => {});
      }
    },
    [desktop]
  );

  useEffect(() => {
    if (!desktop) return;
    desktop
      .getState()
      .then((st) => {
        setDesktopState(st);
        setRemoteUrlInput(st.remoteUrl || '');
        let saved: string | null = null;
        try {
          saved = localStorage.getItem(LANG_STORAGE_KEY);
        } catch {
          // Ignore storage errors
        }
        if (saved) {
          const targetLang = normalizeLang(saved);
          if (st.language !== targetLang) {
            void desktop
              .setLanguage(targetLang)
              .then((updated) => setDesktopState(updated))
              .catch(() => {});
          }
        } else if (st.language) {
          const detected = normalizeLang(st.language);
          setLang(detected);
          setSysNotice(TRANSLATIONS[detected].statusReady);
          try {
            localStorage.setItem(LANG_STORAGE_KEY, detected);
          } catch {
            // Ignore storage errors
          }
        }
      })
      .catch(() => {});
    const unsub = desktop.onWindowState((isMax) => {
      setDesktopState((prev) => (prev ? { ...prev, isMaximized: isMax } : prev));
    });
    return unsub;
  }, [desktop]);

  useEffect(() => {
    if (!token) {
      setCurrentUser(null);
      return;
    }
    if (token) {
      apiFetch<{ user: User }>('/api/v1/me')
        .then(async (res) => {
          if (window.crypto?.subtle) {
            const scopedId = await getOrCreateDeviceIdentity(res.user.username);
            setIdentity(scopedId);
          }
          setCurrentUser(res.user);
        })
        .catch(() => {
          localStorage.removeItem(TOKEN_STORAGE_KEY);
          setToken('');
          setCurrentUser(null);
        });
    } else {
      setCurrentUser(null);
    }
  }, [token, apiFetch]);

  const ensureChannelEpochKeys = useCallback(
    async (ch: Channel, devs: DeviceRecord[]): Promise<Map<number, Uint8Array>> => {
      const keyMap = getAllCachedChannelKeys(ch.id);
      if (!identity) return keyMap;

      if (!keyMap.has(ch.current_epoch) || keyMap.size === 0) {
        const wrappedRes = await apiFetch<{ wrapped_keys: WrappedEpochKeyRecord[] }>(
          `/api/v1/channels/${ch.id}/epoch-keys`
        );
        for (const rec of wrappedRes.wrapped_keys || []) {
          if (keyMap.has(rec.epoch)) continue;
          try {
            const raw = await unwrapEpochKeyFromDevice(
              rec.wrapped_key_b64,
              identity,
              rec.sender_exchange_pub_key,
              ch.id,
              rec.epoch
            );
            cacheChannelKey(ch.id, rec.epoch, raw);
            keyMap.set(rec.epoch, raw);
          } catch {
            // Skip keys wrapped for another device identity
          }
        }
      }

      if (!keyMap.has(ch.current_epoch) && devs.length > 0) {
        const rawKey = generateFreshEpochKey();
        cacheChannelKey(ch.id, ch.current_epoch, rawKey);
        keyMap.set(ch.current_epoch, rawKey);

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

      return keyMap;
    },
    [identity, apiFetch]
  );

  const decryptWireMessages = useCallback(
    async (
      wires: WireEncryptedMessage[],
      devs: DeviceRecord[],
      epochKeys: Map<number, Uint8Array>
    ): Promise<ViewMessage[]> => {
      const devById = new Map(devs.map((d) => [d.id, d]));
      const out: ViewMessage[] = [];
      for (const wire of wires) {
        const epochKey = epochKeys.get(wire.epoch) || getCachedChannelKey(wire.channel_id, wire.epoch);
        if (!epochKey) {
          out.push({
            wire,
            signatureVerified: false,
            decryptError: t.awaitingEpochKey,
          });
          continue;
        }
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
            decryptError: t.keyEpochMismatch,
          });
        }
      }
      return out;
    },
    [t.awaitingEpochKey, t.keyEpochMismatch]
  );

  const refreshWorkspace = useCallback(async () => {
    if (!currentUser) return;
    const [chRes, usrRes, repoRes, sshRes, stRes] = await Promise.all([
      apiFetch<{ channels: Channel[] }>('/api/v1/channels'),
      apiFetch<{ users: User[]; online_user_ids: string[] }>('/api/v1/users'),
      apiFetch<{ repositories: RepoRecord[] }>('/api/v1/repos'),
      apiFetch<{ ssh_keys: SSHKeyRecord[] }>('/api/v1/ssh-keys'),
      fetch('/api/v1/node/status').then((r) => r.json() as Promise<NodeStatus>),
    ]);
    const chList = chRes.channels || [];
    const repoList = repoRes.repositories || [];
    setChannels(chList);
    setUsers(usrRes.users || []);
    setOnlineUserIds(usrRes.online_user_ids || []);
    setRepos(repoList);
    setSshKeys(sshRes.ssh_keys || []);
    setNodeStatus(stRes);

    if (chList.length > 0 && !activeChannelRef.current) {
      setActiveChannelId(chList[0].id);
    }
    if (repoList.length > 0 && !activeRepoSlug) {
      setActiveRepoSlug(repoList[0].slug);
      setActiveRef(repoList[0].default_branch || 'main');
    }
  }, [currentUser, apiFetch, activeRepoSlug]);

  useEffect(() => {
    if (currentUser) {
      refreshWorkspace().catch(() => {});
    }
  }, [currentUser, refreshWorkspace]);

  const loadActiveChannelHistory = useCallback(async () => {
    if (!activeChannel || !currentUser || !identity) return;
    const devRes = await apiFetch<{ devices: DeviceRecord[] }>(
      `/api/v1/channels/${activeChannel.id}/devices`
    );
    const devs = devRes.devices || [];
    setChannelDevices(devs);

    const epochKeys = await ensureChannelEpochKeys(activeChannel, devs);
    const msgRes = await apiFetch<{ messages: WireEncryptedMessage[] }>(
      `/api/v1/channels/${activeChannel.id}/messages`
    );
    const decrypted = await decryptWireMessages(msgRes.messages || [], devs, epochKeys);
    setMessages(decrypted);
  }, [activeChannel, currentUser, identity, apiFetch, ensureChannelEpochKeys, decryptWireMessages]);

  useEffect(() => {
    loadActiveChannelHistory().catch(() => {});
  }, [loadActiveChannelHistory]);

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // Load Git Forge repository tree, commits & pull requests when viewing a repo
  const loadRepoInspector = useCallback(
    async (slug: string, ref: string, pathStr: string) => {
      if (!slug || !currentUser) return;
      const [treeRes, commitsRes, pullsRes] = await Promise.all([
        apiFetch<{ entries: TreeEntry[] }>(
          `/api/v1/repos/${slug}/tree?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(pathStr)}`
        ),
        apiFetch<{ commits: CommitInfo[] }>(
          `/api/v1/repos/${slug}/commits?ref=${encodeURIComponent(ref)}`
        ),
        apiFetch<{ pulls: PullRequestRecord[] }>(`/api/v1/repos/${slug}/pulls`),
      ]);
      setTreeEntries(treeRes.entries || []);
      setRepoCommits(commitsRes.commits || []);
      setRepoPulls(pullsRes.pulls || []);
    },
    [currentUser, apiFetch]
  );

  useEffect(() => {
    if (activeTab === 'forge' && activeRepoSlug) {
      loadRepoInspector(activeRepoSlug, activeRef, treePath).catch(() => {});
    }
  }, [activeTab, activeRepoSlug, activeRef, treePath, loadRepoInspector]);

  // Real-time WebSocket Relay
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

        if (frame.type === 'member.revoked') {
          const p = frame.payload as { user_id: string };
          if (p.user_id === currentUser.id) {
            localStorage.removeItem(TOKEN_STORAGE_KEY);
            setToken('');
            setCurrentUser(null);
            setMessages([]);
            return;
          }
          refreshWorkspace().catch(() => {});
          return;
        }

        if (frame.type === 'repo.created' || frame.type === 'repo.pushed') {
          refreshWorkspace().catch(() => {});
          if (frame.type === 'repo.pushed') {
            const p = frame.payload as { repo_slug: string; branch: string; via: string };
            setSysNotice(t.statusGitPushed(p.repo_slug, p.branch, p.via.toUpperCase()));
            if (p.repo_slug === activeRepoSlug) {
              loadRepoInspector(p.repo_slug, activeRef, treePath).catch(() => {});
            }
          }
          return;
        }

        if (frame.type === 'pr.updated') {
          const p = frame.payload as { repo_slug: string; pull: PullRequestRecord };
          if (p.repo_slug === activeRepoSlug) {
            loadRepoInspector(p.repo_slug, activeRef, treePath).catch(() => {});
          }
          return;
        }

        if (frame.type === 'member.joined') {
          const info = frame.payload as { channel_id: string; device: DeviceRecord };
          const chObj = channelsRef.current.find((c) => c.id === info.channel_id);
          const targetEpoch = chObj?.current_epoch || 1;
          const rawKey = getCachedChannelKey(info.channel_id, targetEpoch);
          if (rawKey && info.device?.exchange_pub_key) {
            const wrapped = await wrapEpochKeyForDevice(
              rawKey,
              identity,
              info.device.exchange_pub_key,
              info.channel_id,
              targetEpoch
            );
            await apiFetch(`/api/v1/channels/${info.channel_id}/epoch-keys`, {
              method: 'POST',
              body: JSON.stringify({
                wrapped_keys: [
                  {
                    channel_id: info.channel_id,
                    epoch: targetEpoch,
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

        if (frame.type === 'epoch.rotated') {
          await refreshWorkspace().catch(() => {});
          if (frame.channel_id === activeChannelRef.current) {
            await loadActiveChannelHistory().catch(() => {});
          }
          return;
        }

        if (frame.type === 'epoch.key' && frame.channel_id === activeChannelRef.current) {
          loadActiveChannelHistory().catch(() => {});
          return;
        }

        if (frame.type === 'message.new' && frame.channel_id === activeChannelRef.current) {
          const wire = frame.payload as WireEncryptedMessage;
          let epochKey = getCachedChannelKey(wire.channel_id, wire.epoch);
          if (!epochKey) {
            const wrappedRes = await apiFetch<{ wrapped_keys: WrappedEpochKeyRecord[] }>(
              `/api/v1/channels/${wire.channel_id}/epoch-keys`
            );
            for (const rec of wrappedRes.wrapped_keys || []) {
              try {
                const raw = await unwrapEpochKeyFromDevice(
                  rec.wrapped_key_b64,
                  identity,
                  rec.sender_exchange_pub_key,
                  wire.channel_id,
                  rec.epoch
                );
                cacheChannelKey(wire.channel_id, rec.epoch, raw);
                if (rec.epoch === wire.epoch) epochKey = raw;
              } catch {
                // Ignore
              }
            }
          }
          const keyMap = new Map<number, Uint8Array>();
          if (epochKey) keyMap.set(wire.epoch, epochKey);
          const devRes = await apiFetch<{ devices: DeviceRecord[] }>(
            `/api/v1/channels/${wire.channel_id}/devices`
          );
          const devs = devRes.devices || [];
          const [dec] = await decryptWireMessages([wire], devs, keyMap);
          setMessages((prev) => (prev.some((m) => m.wire.id === wire.id) ? prev : [...prev, dec]));
        }
      } catch {
        // Ignore malformed frame
      }
    };

    return () => ws.close();
  }, [
    token,
    currentUser,
    identity,
    activeRepoSlug,
    activeRef,
    treePath,
    apiFetch,
    decryptWireMessages,
    loadActiveChannelHistory,
    loadRepoInspector,
    refreshWorkspace,
    t,
  ]);

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    if (!window.crypto?.subtle) {
      setAuthError(t.webCryptoErr);
      return;
    }
    setAuthError('');
    setAuthBusy(true);
    try {
      const scopedIdentity = await getOrCreateDeviceIdentity(username);
      setIdentity(scopedIdentity);
      const endpoint = authMode === 'register' ? '/api/v1/auth/register' : '/api/v1/auth/login';
      const res = await apiFetch<{ token: string; user: User }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          username,
          display_name: displayName || username,
          password,
          invite_code: inviteCode,
          device_id: scopedIdentity.deviceId,
          device_label: navigator.platform || 'Workstation',
          identity_pub_key: scopedIdentity.identityPublicSpkiB64,
          exchange_pub_key: scopedIdentity.exchangePublicSpkiB64,
          fingerprint: scopedIdentity.fingerprint,
        }),
      });
      localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
      setToken(res.token);
      setCurrentUser(res.user);
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : t.authFailed);
    } finally {
      setAuthBusy(false);
    }
  }

  async function broadcastEncryptedPayload(ch: Channel, payload: DecryptedPayload) {
    if (!identity) return;
    let epochKey = getCachedChannelKey(ch.id, ch.current_epoch);
    if (!epochKey) {
      const devRes = await apiFetch<{ devices: DeviceRecord[] }>(
        `/api/v1/channels/${ch.id}/devices`
      );
      const keyMap = await ensureChannelEpochKeys(ch, devRes.devices || channelDevices);
      epochKey = keyMap.get(ch.current_epoch) || null;
    }
    if (!epochKey) {
      throw new Error(t.channelE2eeUnavailable);
    }
    const { ciphertextEnvelope, signatureB64 } = await encryptAndSignMessage(
      payload,
      epochKey,
      ch.id,
      ch.current_epoch,
      identity
    );
    await apiFetch(`/api/v1/channels/${ch.id}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        epoch: ch.current_epoch,
        cipher_suite: CIPHER_SUITE_ID,
        ciphertext_envelope: ciphertextEnvelope,
        signature_b64: signatureB64,
        has_code_snippet: Boolean(payload.code || payload.gitSync || payload.prEvent),
      }),
    });
  }

  async function handleSendMessage(e: FormEvent) {
    e.preventDefault();
    if (!activeChannel || !identity || sending) return;
    if (!draftText.trim() && (!attachCodeOpen || !codeContent.trim())) return;

    setSending(true);
    try {
      const codeObj: CodeAttachment | undefined =
        attachCodeOpen && codeContent.trim()
          ? {
              filename: codeFilename.trim() || 'snippet.go',
              language: codeLang,
              content: codeContent,
            }
          : undefined;

      await broadcastEncryptedPayload(activeChannel, {
        v: 1,
        text: draftText.trim(),
        code: codeObj,
        replyTo: replyTarget || undefined,
        sentAt: Date.now(),
      });

      setDraftText('');
      setReplyTarget(null);
      if (codeObj) {
        setCodeContent('');
        setAttachCodeOpen(false);
      }
      setSysNotice(t.statusEnvelopeSent);
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusSendErr);
    } finally {
      setSending(false);
    }
  }

  const decryptMediaToURL = useCallback(
    async (media: MediaAttachment): Promise<string> => {
      const cached = mediaUrlCacheRef.current.get(media.blobId);
      if (cached) return cached;

      const existing = mediaInFlightRef.current.get(media.blobId);
      if (existing) return existing;

      const task = (async () => {
        const rawKey = base64ToBytes(media.fileKeyB64);
        const baseIv = base64ToBytes(media.baseIvB64);
        const plainChunks: BlobPart[] = [];

        for (let i = 0; i < media.chunkCount; i++) {
          const resp = await fetch(`/api/v1/blobs/${media.blobId}/chunks/${i}`, {
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          });
          if (!resp.ok) {
            throw new Error(`Chunk ${i} HTTP ${resp.status}`);
          }
          const cipherBytes = new Uint8Array(await resp.arrayBuffer());
          const plain = await decryptMediaChunk(
            cipherBytes,
            rawKey,
            baseIv,
            media.blobId,
            i,
            i === media.chunkCount - 1
          );
          const copy = new Uint8Array(plain.byteLength);
          copy.set(plain);
          plainChunks.push(copy.buffer);
        }

        const outBlob = new Blob(plainChunks, {
          type: media.mimeType || 'application/octet-stream',
        });
        const objUrl = URL.createObjectURL(outBlob);
        mediaUrlCacheRef.current.set(media.blobId, objUrl);
        return objUrl;
      })();

      mediaInFlightRef.current.set(media.blobId, task);
      try {
        return await task;
      } finally {
        mediaInFlightRef.current.delete(media.blobId);
      }
    },
    [token]
  );

  async function encryptAndUploadMedia(
    rawBlob: Blob,
    opts: {
      kind: 'voice' | 'image' | 'video' | 'file';
      filename: string;
      mimeType: string;
      durationSec?: number;
      waveform?: number[];
      width?: number;
      height?: number;
    }
  ) {
    if (!activeChannel || !identity || !token) return;
    setSending(true);
    try {
      setUploadStatus(t.statusInitUpload(opts.filename));
      const initRes = await apiFetch<{
        blob_id: string;
        chunk_size_bytes: number;
        max_attachment_bytes: number;
      }>(`/api/v1/channels/${activeChannel.id}/blobs`, {
        method: 'POST',
        body: '{}',
      });

      if (rawBlob.size > initRes.max_attachment_bytes) {
        throw new Error(t.statusFileTooLarge(formatBytes(initRes.max_attachment_bytes)));
      }

      const chunkSize = initRes.chunk_size_bytes || 4 * 1024 * 1024;
      const chunkCount = Math.max(1, Math.ceil(rawBlob.size / chunkSize));
      const fileKey = generateRandomBytes(32);
      const baseIv = generateRandomBytes(12);
      const chunkHashes: string[] = [];
      let totalCipherBytes = 0;

      for (let i = 0; i < chunkCount; i++) {
        setUploadStatus(t.statusUploadingChunk(i + 1, chunkCount));
        const slice = rawBlob.slice(i * chunkSize, (i + 1) * chunkSize);
        const plainBytes = new Uint8Array(await slice.arrayBuffer());
        const cipherBytes = await encryptMediaChunk(
          plainBytes,
          fileKey,
          baseIv,
          initRes.blob_id,
          i,
          i === chunkCount - 1
        );
        totalCipherBytes += cipherBytes.byteLength;
        chunkHashes.push(await sha256Hex(cipherBytes));

        const putRes = await fetch(`/api/v1/blobs/${initRes.blob_id}/chunks/${i}`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/octet-stream',
          },
          body: cipherBytes.slice().buffer,
        });
        if (!putRes.ok) {
          throw new Error(`Upload chunk ${i} failed (HTTP ${putRes.status})`);
        }
      }

      const cipherSha256 = await sha256Hex(new TextEncoder().encode(chunkHashes.join(':')));
      await apiFetch(`/api/v1/blobs/${initRes.blob_id}/complete`, {
        method: 'POST',
        body: JSON.stringify({
          chunk_count: chunkCount,
          total_bytes: totalCipherBytes,
          cipher_sha256: cipherSha256,
        }),
      });

      const mediaMeta: MediaAttachment = {
        blobId: initRes.blob_id,
        kind: opts.kind,
        filename: opts.filename,
        mimeType: opts.mimeType,
        sizeBytes: rawBlob.size,
        chunkCount,
        fileKeyB64: bytesToBase64(fileKey),
        baseIvB64: bytesToBase64(baseIv),
        cipherSha256,
        durationSec: opts.durationSec,
        waveform: opts.waveform,
        width: opts.width,
        height: opts.height,
      };

      await broadcastEncryptedPayload(activeChannel, {
        v: 1,
        text: draftText.trim(),
        media: mediaMeta,
        replyTo: replyTarget || undefined,
        sentAt: Date.now(),
      });
      setDraftText('');
      setReplyTarget(null);
      setSysNotice(t.statusMediaDispatched(opts.kind));
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusMediaFailed);
    } finally {
      setUploadStatus('');
      setSending(false);
    }
  }

  async function processAndSendFile(file: File) {
    if (file.type.startsWith('image/')) {
      setUploadStatus(t.statusStrippingExif);
      const clean = await stripImageExif(file);
      const ext = clean.blob.type === 'image/png' ? 'png' : 'webp';
      const base = file.name.replace(/\.[^.]+$/, '') || 'image';
      await encryptAndUploadMedia(clean.blob, {
        kind: 'image',
        filename: `${base}.${ext}`,
        mimeType: clean.blob.type || file.type,
        width: clean.width,
        height: clean.height,
      });
      return;
    }
    const kind = file.type.startsWith('video/')
      ? 'video'
      : file.type.startsWith('audio/')
      ? 'voice'
      : 'file';
    await encryptAndUploadMedia(file, {
      kind,
      filename: file.name || 'attachment.bin',
      mimeType: file.type || 'application/octet-stream',
    });
  }

  function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      void processAndSendFile(file);
    }
  }

  function handleComposerPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.kind === 'file' && it.type.startsWith('image/')) {
        const pasted = it.getAsFile();
        if (pasted) {
          e.preventDefault();
          void processAndSendFile(pasted);
          return;
        }
      }
    }
  }

  async function startVoiceRecording() {
    if (recording || !navigator.mediaDevices?.getUserMedia) {
      setSysNotice(t.statusMicUnavailable);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      recSamplesRef.current = [];
      recSendIntentRef.current = false;
      recStartRef.current = Date.now();
      setRecSeconds(0);
      setRecBars(Array(40).fill(18));
      setRecording(true);

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      const dataArr = new Uint8Array(analyser.frequencyBinCount);

      const mimeCandidate = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';
      const recorder = mimeCandidate
        ? new MediaRecorder(stream, { mimeType: mimeCandidate })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = () => {
        const shouldSend = recSendIntentRef.current;
        const durationSec = Math.max(1, (Date.now() - recStartRef.current) / 1000);
        const waveform = resampleWaveform(recSamplesRef.current, 40);
        const blobType = recorder.mimeType || 'audio/webm';

        if (recTimerRef.current) {
          window.clearInterval(recTimerRef.current);
          recTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close().catch(() => {});
        audioStreamRef.current = null;
        audioCtxRef.current = null;
        mediaRecorderRef.current = null;
        setRecording(false);

        if (shouldSend && chunks.length > 0) {
          const voiceBlob = new Blob(chunks, { type: blobType });
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          void encryptAndUploadMedia(voiceBlob, {
            kind: 'voice',
            filename: `voice-${stamp}.webm`,
            mimeType: blobType,
            durationSec,
            waveform,
          });
        }
      };

      recTimerRef.current = window.setInterval(() => {
        analyser.getByteTimeDomainData(dataArr);
        let peak = 0;
        for (let i = 0; i < dataArr.length; i++) {
          const amp = Math.abs(dataArr[i] - 128) / 128;
          if (amp > peak) peak = amp;
        }
        const scaled = Math.max(12, Math.min(100, Math.round(peak * 220)));
        recSamplesRef.current.push(scaled);
        setRecBars(resampleWaveform(recSamplesRef.current, 40));
        setRecSeconds(Math.floor((Date.now() - recStartRef.current) / 1000));
      }, 120);

      recorder.start(250);
    } catch (err) {
      setRecording(false);
      setSysNotice(err instanceof Error ? err.message : t.statusMicDenied);
    }
  }

  function stopVoiceRecording(send: boolean) {
    recSendIntentRef.current = send;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      setRecording(false);
    }
  }

  function openPushDrawer(msgId: string, code: CodeAttachment) {
    if (pushDrawerMsgId === msgId) {
      setPushDrawerMsgId('');
      return;
    }
    const defaultRepo = linkedRepoForChannel?.slug || repos[0]?.slug || '';
    const isPatch =
      code.language === 'diff' ||
      code.filename.endsWith('.diff') ||
      code.filename.endsWith('.patch');

    setPushDrawerMsgId(msgId);
    setPushRepoSlug(defaultRepo);
    setPushBranch('main');
    setPushMode(isPatch ? 'patch' : 'file');
    setPushFilePath(isPatch ? '' : code.filename);
    setPushCommitMsg(
      isPatch ? `patch: apply ${code.filename} from chat` : `feat: update ${code.filename} from chat`
    );
  }

  async function handlePushCodeToRepo(code: CodeAttachment) {
    if (!activeChannel || pushBusy) return;
    setPushBusy(true);
    try {
      let targetSlug = pushRepoSlug.trim();
      // Auto-initialize a repository if the bunker has zero repos yet
      if (!targetSlug) {
        targetSlug = activeChannel.slug === 'general' ? 'core-repo' : activeChannel.slug;
        await apiFetch('/api/v1/repos', {
          method: 'POST',
          body: JSON.stringify({
            slug: targetSlug,
            description: `Auto-initialized from #${activeChannel.slug}`,
            default_branch: 'main',
            linked_channel_id: activeChannel.id,
          }),
        });
      }

      const res = await apiFetch<{
        repo_slug: string;
        branch: string;
        commit: CommitInfo;
      }>(`/api/v1/repos/${targetSlug}/chat-commit`, {
        method: 'POST',
        body: JSON.stringify({
          branch: pushBranch.trim() || 'main',
          file_path: pushFilePath.trim(),
          content: code.content,
          mode: pushMode,
          message: pushCommitMsg.trim() || `Update ${code.filename}`,
        }),
      });

      const syncMeta: GitSyncAttachment = {
        repoSlug: res.repo_slug,
        branch: res.branch,
        sha: res.commit.sha,
        shortSha: res.commit.short_sha,
        subject: res.commit.subject,
        filePath: pushMode === 'file' ? pushFilePath.trim() : undefined,
      };

      await broadcastEncryptedPayload(activeChannel, {
        v: 1,
        text: '',
        gitSync: syncMeta,
        sentAt: Date.now(),
      });

      setPushDrawerMsgId('');
      setSysNotice(t.statusCommitted(res.commit.short_sha, res.repo_slug, res.branch));
      await refreshWorkspace();
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusCommitFailed);
    } finally {
      setPushBusy(false);
    }
  }

  async function inspectCommitInForge(repoSlug: string, sha: string, branch?: string) {
    setActiveRepoSlug(repoSlug);
    if (branch) setActiveRef(branch);
    setForgeSubView('commits');
    setActiveTab('forge');
    try {
      const detail = await apiFetch<CommitInfo>(`/api/v1/repos/${repoSlug}/commits/${sha}`);
      setSelectedCommit(detail);
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusCommitFetchFailed);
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
      setSysNotice(err instanceof Error ? err.message : t.statusChannelErr);
    }
  }

  async function handleCreateRepo(e: FormEvent) {
    e.preventDefault();
    if (!newRepoSlug.trim()) return;
    try {
      const created = await apiFetch<RepoRecord>('/api/v1/repos', {
        method: 'POST',
        body: JSON.stringify({
          slug: newRepoSlug.trim(),
          description: newRepoDesc.trim(),
          default_branch: 'main',
        }),
      });
      await refreshWorkspace();
      setActiveRepoSlug(created.slug);
      setActiveRef(created.default_branch);
      setTreePath('');
      setViewingBlob(null);
      setNewRepoSlug('');
      setNewRepoDesc('');
      setNewRepoOpen(false);
      setSysNotice(t.statusRepoInit(created.slug));
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusRepoCreateErr);
    }
  }

  async function handleWebDirectCommit(e: FormEvent) {
    e.preventDefault();
    if (!activeRepo) return;
    try {
      const res = await apiFetch<{ commit: CommitInfo }>(
        `/api/v1/repos/${activeRepo.slug}/chat-commit`,
        {
          method: 'POST',
          body: JSON.stringify({
            branch: activeRef || activeRepo.default_branch,
            file_path: webCommitPath.trim(),
            content: webCommitContent,
            mode: 'file',
            message: webCommitMsg.trim() || `Update ${webCommitPath}`,
          }),
        }
      );
      setSysNotice(t.statusCommitShort(res.commit.short_sha));
      setForgeSubView('tree');
      setViewingBlob(null);
      await refreshWorkspace();
      await loadRepoInspector(activeRepo.slug, activeRef || 'main', treePath);
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusCommitFailed);
    }
  }

  async function handleOpenTreeEntry(entry: TreeEntry) {
    if (!activeRepo) return;
    if (entry.type === 'tree') {
      setViewingBlob(null);
      setTreePath(entry.path);
      return;
    }
    try {
      const res = await apiFetch<{ path: string; content: string }>(
        `/api/v1/repos/${activeRepo.slug}/blob?ref=${encodeURIComponent(activeRef)}&path=${encodeURIComponent(entry.path)}`
      );
      setViewingBlob(res);
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusBlobReadErr);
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
      setSysNotice(t.statusInviteCopied(inv.code));
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusInviteErr);
    }
  }

  async function handleAddSSHKey(e: FormEvent) {
    e.preventDefault();
    if (!newSshPub.trim()) return;
    try {
      await apiFetch('/api/v1/ssh-keys', {
        method: 'POST',
        body: JSON.stringify({
          title: newSshTitle.trim() || 'Workstation',
          public_key: newSshPub.trim(),
        }),
      });
      setNewSshTitle('');
      setNewSshPub('');
      await refreshWorkspace();
      setSysNotice(t.statusSshRegistered);
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusInvalidSshKey);
    }
  }

  async function handleDeleteSSHKey(id: string) {
    await apiFetch(`/api/v1/ssh-keys/${id}`, { method: 'DELETE' });
    await refreshWorkspace();
    setSysNotice(t.statusSshRevoked);
  }

  async function handleDownloadBackup() {
    if (backupPass.length < 8) {
      setSysNotice(t.statusPassphraseShort);
      return;
    }
    const json = await exportEncryptedKeyBackup(backupPass, currentUser?.username || 'default');
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `devbunker-vault-${currentUser?.username || 'key'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupPass('');
    setSysNotice(t.statusVaultExported);
  }

  function handleVaultFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setVaultImportName(file.name);
    void file.text().then((txt) => setVaultImportJson(txt));
  }

  async function handleImportBackup(e?: FormEvent) {
    if (e) e.preventDefault();
    if (!vaultImportJson.trim()) {
      setSysNotice(t.statusVaultImportErr);
      return;
    }
    if (vaultImportPass.length < 8) {
      setSysNotice(t.statusPassphraseShort);
      return;
    }
    setVaultImportBusy(true);
    try {
      const scope = currentUser?.username || username.trim() || 'default';
      const res = await importEncryptedKeyBackup(vaultImportJson, vaultImportPass, scope);
      setIdentity(res.identity);
      setVaultImportJson('');
      setVaultImportName('');
      setVaultImportPass('');
      setAuthVaultOpen(false);
      setSysNotice(t.statusVaultImported(res.importedChannelKeys));
      if (currentUser && activeChannel) {
        await loadActiveChannelHistory();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : t.statusVaultImportErr;
      setSysNotice(msg);
      if (!currentUser) setAuthError(msg);
    } finally {
      setVaultImportBusy(false);
    }
  }

  const rotateChannelEpoch = useCallback(
    async (ch: Channel): Promise<number> => {
      if (!identity) throw new Error(t.channelE2eeUnavailable);
      const nextEpoch = ch.current_epoch + 1;
      const devRes = await apiFetch<{ devices: DeviceRecord[] }>(
        `/api/v1/channels/${ch.id}/devices`
      );
      const devs = devRes.devices || [];
      const freshKey = generateFreshEpochKey();
      const wrappedBatch: WrappedEpochKeyRecord[] = [];
      for (const d of devs) {
        const wrappedB64 = await wrapEpochKeyForDevice(
          freshKey,
          identity,
          d.exchange_pub_key,
          ch.id,
          nextEpoch
        );
        wrappedBatch.push({
          channel_id: ch.id,
          epoch: nextEpoch,
          recipient_device_id: d.id,
          sender_device_id: identity.deviceId,
          sender_exchange_pub_key: identity.exchangePublicSpkiB64,
          wrapped_key_b64: wrappedB64,
        });
      }
      await apiFetch(`/api/v1/channels/${ch.id}/rotate-epoch`, {
        method: 'POST',
        body: JSON.stringify({
          epoch: nextEpoch,
          wrapped_keys: wrappedBatch,
        }),
      });
      cacheChannelKey(ch.id, nextEpoch, freshKey);
      setChannels((prev) =>
        prev.map((item) => (item.id === ch.id ? { ...item, current_epoch: nextEpoch } : item))
      );
      setSysNotice(t.statusEpochRotated(nextEpoch, devs.length));
      return nextEpoch;
    },
    [identity, apiFetch, t]
  );

  async function handleRotateActiveChannel() {
    if (!activeChannel || rotatingEpoch) return;
    setRotatingEpoch(true);
    try {
      await rotateChannelEpoch(activeChannel);
      await loadActiveChannelHistory();
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusEpochRotateErr);
    } finally {
      setRotatingEpoch(false);
    }
  }

  async function handleRevokeUser(target: User) {
    if (!window.confirm(t.confirmRevokeMember(target.username))) return;
    try {
      await apiFetch(`/api/v1/users/${target.id}/revoke`, { method: 'POST' });
      for (const ch of channels) {
        try {
          await rotateChannelEpoch(ch);
        } catch {
          // Continue rotating remaining channels
        }
      }
      await refreshWorkspace();
      await loadActiveChannelHistory();
      setSysNotice(t.statusMemberRevoked(target.username));
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusEpochRotateErr);
    }
  }

  async function loadPullRequestDetail(repoSlug: string, prId: string) {
    try {
      const detail = await apiFetch<PullRequestDetailResponse>(
        `/api/v1/repos/${repoSlug}/pulls/${prId}`
      );
      setSelectedPrDetail(detail);
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusCommitFetchFailed);
    }
  }

  async function inspectPrInForge(repoSlug: string, prId: string) {
    setActiveRepoSlug(repoSlug);
    setForgeSubView('pulls');
    setActiveTab('forge');
    await loadPullRequestDetail(repoSlug, prId);
  }

  async function handleCreatePullRequest(e: FormEvent) {
    e.preventDefault();
    if (!activeRepo || prBusy || !newPrTitle.trim() || !newPrSource || !newPrTarget) return;
    setPrBusy(true);
    try {
      const res = await apiFetch<PullRequestDetailResponse>(
        `/api/v1/repos/${activeRepo.slug}/pulls`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: newPrTitle.trim(),
            description: newPrDesc.trim(),
            source_branch: newPrSource,
            target_branch: newPrTarget,
          }),
        }
      );
      setSelectedPrDetail(res);
      setNewPrOpen(false);
      setNewPrTitle('');
      setNewPrDesc('');
      setSysNotice(t.statusPrCreated(res.pull.number));
      await loadRepoInspector(activeRepo.slug, activeRef, treePath);

      const linkedCh = channels.find(
        (c) => c.id === activeRepo.linked_channel_id || c.slug === activeRepo.slug
      );
      if (linkedCh && identity) {
        const prMeta: PullRequestAttachment = {
          repoSlug: activeRepo.slug,
          prId: res.pull.id,
          prNumber: res.pull.number,
          title: res.pull.title,
          sourceBranch: res.pull.source_branch,
          targetBranch: res.pull.target_branch,
          status: res.pull.status,
        };
        await broadcastEncryptedPayload(linkedCh, {
          v: 1,
          text: '',
          prEvent: prMeta,
          sentAt: Date.now(),
        }).catch(() => {});
      }
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusCommitFailed);
    } finally {
      setPrBusy(false);
    }
  }

  async function handleMergePullRequest(pr: PullRequestRecord) {
    if (!activeRepo || prBusy) return;
    setPrBusy(true);
    try {
      const res = await apiFetch<{ pull: PullRequestRecord; commit: CommitInfo }>(
        `/api/v1/repos/${activeRepo.slug}/pulls/${pr.id}/merge`,
        { method: 'POST', body: '{}' }
      );
      setSysNotice(t.statusPrMerged(res.pull.number, res.commit.short_sha));
      await refreshWorkspace();
      await loadRepoInspector(activeRepo.slug, activeRef, treePath);
      await loadPullRequestDetail(activeRepo.slug, pr.id);

      const linkedCh = channels.find(
        (c) => c.id === activeRepo.linked_channel_id || c.slug === activeRepo.slug
      );
      if (linkedCh && identity) {
        await broadcastEncryptedPayload(linkedCh, {
          v: 1,
          text: '',
          prEvent: {
            repoSlug: activeRepo.slug,
            prId: res.pull.id,
            prNumber: res.pull.number,
            title: res.pull.title,
            sourceBranch: res.pull.source_branch,
            targetBranch: res.pull.target_branch,
            status: 'merged',
            mergeShortSha: res.commit.short_sha,
          },
          sentAt: Date.now(),
        }).catch(() => {});
      }
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusCommitFailed);
    } finally {
      setPrBusy(false);
    }
  }

  async function handleClosePullRequest(pr: PullRequestRecord) {
    if (!activeRepo || prBusy) return;
    setPrBusy(true);
    try {
      const res = await apiFetch<{ pull: PullRequestRecord }>(
        `/api/v1/repos/${activeRepo.slug}/pulls/${pr.id}/close`,
        { method: 'POST', body: '{}' }
      );
      setSysNotice(t.statusPrClosed(res.pull.number));
      await loadRepoInspector(activeRepo.slug, activeRef, treePath);
      await loadPullRequestDetail(activeRepo.slug, pr.id);
    } catch (err) {
      setSysNotice(err instanceof Error ? err.message : t.statusCommitFailed);
    } finally {
      setPrBusy(false);
    }
  }

  function jumpToMessage(msgId: string) {
    setActiveTab('messenger');
    setHighlightMsgId(msgId);
    window.setTimeout(() => {
      document.getElementById(`msg-${msgId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 40);
    window.setTimeout(() => {
      setHighlightMsgId((prev) => (prev === msgId ? '' : prev));
    }, 2200);
  }

  useEffect(() => {
    if (!currentUser) return;
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
        setCmdQuery('');
        setCmdSelectedIdx(0);
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentUser]);

  useEffect(() => {
    if (cmdOpen) {
      window.setTimeout(() => cmdInputRef.current?.focus(), 20);
    }
  }, [cmdOpen]);

  const commandItems = useMemo<CommandItem[]>(() => {
    const q = cmdQuery.trim().toLowerCase();
    const list: CommandItem[] = [];

    if (q.length > 0) {
      for (const m of messages) {
        if (!m.decrypted) continue;
        const haystack = [
          m.decrypted.text,
          m.decrypted.code?.filename || '',
          m.decrypted.code?.content || '',
          m.wire.sender_username,
        ]
          .join(' ')
          .toLowerCase();
        if (haystack.includes(q)) {
          const preview = (
            m.decrypted.text ||
            m.decrypted.code?.filename ||
            m.decrypted.media?.filename ||
            '...'
          ).slice(0, 72);
          list.push({
            id: `msg-${m.wire.id}`,
            group: t.cmdGroupMessages,
            title: `@${m.wire.sender_username}: ${preview}`,
            meta: `SEQ:${m.wire.seq_id}`,
            run: () => {
              setCmdOpen(false);
              jumpToMessage(m.wire.id);
            },
          });
        }
      }
    }

    for (const ch of channels) {
      const label = `${ch.kind === 'repo' ? 'git/' : '#'}${ch.slug}`;
      if (!q || label.toLowerCase().includes(q) || ch.topic.toLowerCase().includes(q)) {
        list.push({
          id: `ch-${ch.id}`,
          group: t.cmdGroupChannels,
          title: label,
          meta: `E${ch.current_epoch}`,
          run: () => {
            setCmdOpen(false);
            setActiveChannelId(ch.id);
            setActiveTab('messenger');
          },
        });
      }
    }

    for (const r of repos) {
      const label = `${r.slug}.git`;
      if (!q || label.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)) {
        list.push({
          id: `repo-${r.id}`,
          group: t.cmdGroupRepos,
          title: label,
          meta: r.head_commit?.short_sha || t.initTag,
          run: () => {
            setCmdOpen(false);
            setActiveRepoSlug(r.slug);
            setActiveRef(r.default_branch || 'main');
            setActiveTab('forge');
          },
        });
      }
    }

    const actions: CommandItem[] = [
      ...(activeChannel
        ? [
            {
              id: 'act-rotate',
              group: t.cmdGroupActions,
              title: t.cmdActionRotateKey,
              meta: `E${activeChannel.current_epoch} -> E${activeChannel.current_epoch + 1}`,
              run: () => {
                setCmdOpen(false);
                void handleRotateActiveChannel();
              },
            },
          ]
        : []),
      {
        id: 'act-new-repo',
        group: t.cmdGroupActions,
        title: t.cmdActionNewRepo,
        meta: 'GIT FORGE',
        run: () => {
          setCmdOpen(false);
          setNewRepoOpen(true);
          setActiveTab('forge');
        },
      },
      {
        id: 'act-new-ch',
        group: t.cmdGroupActions,
        title: t.cmdActionNewChannel,
        meta: 'MESSENGER',
        run: () => {
          setCmdOpen(false);
          setNewChannelOpen(true);
          setActiveTab('messenger');
        },
      },
      {
        id: 'act-vault',
        group: t.cmdGroupActions,
        title: t.cmdActionAccessVault,
        meta: 'SSH / VAULT',
        run: () => {
          setCmdOpen(false);
          setActiveTab('access');
        },
      },
      ...(desktop
        ? [
            {
              id: 'act-desktop',
              group: t.cmdGroupActions,
              title: t.cmdActionDesktopNode,
              meta: 'DESKTOP',
              run: () => {
                setCmdOpen(false);
                setDesktopModalOpen(true);
              },
            },
          ]
        : []),
    ];

    for (const act of actions) {
      if (!q || act.title.toLowerCase().includes(q) || act.meta.toLowerCase().includes(q)) {
        list.push(act);
      }
    }

    return list.slice(0, 24);
  }, [cmdQuery, messages, channels, repos, activeChannel, desktop, t]);

  function handleLogout() {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken('');
    setCurrentUser(null);
    setMessages([]);
  }

  function renderMonospaceCodeBlock(content: string, isDiffMode: boolean) {
    const lines = content.replace(/\n$/, '').split('\n');
    return (
      <div className="code-scroll">
        {lines.map((line, i) => {
          let cls = 'code-line';
          if (isDiffMode) {
            if (line.startsWith('+') && !line.startsWith('+++')) cls += ' add';
            else if (line.startsWith('-') && !line.startsWith('---')) cls += ' del';
          }
          return (
            <div key={i} className={cls}>
              <span className="code-ln">{i + 1}</span>
              <span className="code-txt">{line || ' '}</span>
            </div>
          );
        })}
      </div>
    );
  }

  function renderLangSelect() {
    return (
      <select
        className="lang-select"
        aria-label={t.interfaceLanguage}
        title={t.interfaceLanguage}
        value={lang}
        onChange={(e) => changeLanguage(e.target.value as LangCode)}
      >
        {SUPPORTED_LANGUAGES.map((opt) => (
          <option key={opt.code} value={opt.code}>
            {opt.label}
          </option>
        ))}
      </select>
    );
  }

  function renderWindowControls() {
    if (!desktop) return null;
    const isRemote = desktopState?.mode === 'remote';
    return (
      <>
        <button
          type="button"
          className={`btn ${isRemote ? 'tag-amber' : 'btn-tactical'}`}
          style={{ padding: '3px 8px', fontSize: 10.5 }}
          onClick={() => {
            setDesktopError('');
            setDesktopModalOpen(true);
          }}
          title={t.nodeSettingsTooltip}
        >
          {isRemote ? t.nodeRemoteBadge : t.nodeLocalBadge}
        </button>
        <div className="win-controls">
          <button
            type="button"
            className="win-btn"
            title={t.winMinimize}
            onClick={() => void desktop.minimize()}
          >
            _
          </button>
          <button
            type="button"
            className="win-btn"
            title={desktopState?.isMaximized ? t.winRestore : t.winMaximize}
            onClick={() => void desktop.toggleMaximize()}
          >
            {desktopState?.isMaximized ? '[]' : '[ ]'}
          </button>
          <button
            type="button"
            className="win-btn win-close"
            title={t.winCloseToTray}
            onClick={() => void desktop.closeToTray()}
          >
            X
          </button>
        </div>
      </>
    );
  }

  function renderCommandPalette() {
    if (!cmdOpen) return null;
    let lastGroup = '';
    return (
      <div className="cmd-palette-backdrop" onClick={() => setCmdOpen(false)}>
        <div className="cmd-palette" onClick={(e) => e.stopPropagation()}>
          <div className="cmd-head">
            <input
              ref={cmdInputRef}
              className="input mono"
              placeholder={t.cmdPalettePlaceholder}
              value={cmdQuery}
              onChange={(e) => {
                setCmdQuery(e.target.value);
                setCmdSelectedIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setCmdSelectedIdx((i) => Math.min(Math.max(0, commandItems.length - 1), i + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setCmdSelectedIdx((i) => Math.max(0, i - 1));
                } else if (e.key === 'Enter' && commandItems[cmdSelectedIdx]) {
                  e.preventDefault();
                  commandItems[cmdSelectedIdx].run();
                } else if (e.key === 'Escape') {
                  setCmdOpen(false);
                }
              }}
            />
            <span className="tag tag-ok">{t.cmdZeroKnowledgeBadge}</span>
          </div>
          <div className="cmd-list">
            {commandItems.length === 0 ? (
              <div style={{ padding: 18, fontFamily: 'var(--font-mono)', fontSize: 12, color: '#62626d' }}>
                {t.cmdNoMatches}
              </div>
            ) : (
              commandItems.map((item, idx) => {
                const showGroup = item.group !== lastGroup;
                lastGroup = item.group;
                return (
                  <div key={item.id}>
                    {showGroup && <div className="cmd-group-head">{item.group}</div>}
                    <button
                      type="button"
                      className={`cmd-item ${idx === cmdSelectedIdx ? 'active' : ''}`}
                      onMouseEnter={() => setCmdSelectedIdx(idx)}
                      onClick={() => item.run()}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.title}
                      </span>
                      <span style={{ color: '#62626d', fontSize: 10.5, flexShrink: 0 }}>{item.meta}</span>
                    </button>
                  </div>
                );
              })
            )}
          </div>
          <div className="cmd-foot">
            <span>{t.cmdZeroKnowledgeBadge}</span>
            <span>{t.cmdShortcutHint}</span>
          </div>
        </div>
      </div>
    );
  }

  function renderDesktopModal() {
    if (!desktop || !desktopModalOpen) return null;
    const mode = desktopState?.mode || 'local';
    return (
      <div className="modal-backdrop" onClick={() => setDesktopModalOpen(false)}>
        <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
          <div className="modal-head">
            <span>{t.desktopModalTitle}</span>
            <button
              type="button"
              className="btn"
              style={{ padding: '2px 7px', fontSize: 10.5 }}
              onClick={() => setDesktopModalOpen(false)}
            >
              {t.close}
            </button>
          </div>
          <div className="modal-body">
            {desktopError && <div className="alert-err">[ERR] {desktopError}</div>}

            <div style={{ marginBottom: 14 }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: '#62626d', marginBottom: 6 }}>
                {t.interfaceLanguage}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                {SUPPORTED_LANGUAGES.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    className={`btn ${lang === opt.code ? 'btn-tactical' : ''}`}
                    style={{ padding: '5px 4px', fontSize: 10.5 }}
                    onClick={() => changeLanguage(opt.code)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ marginBottom: 14 }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: '#62626d', marginBottom: 6 }}>
                {t.connectionMode}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  className={`btn ${mode === 'local' ? 'btn-tactical' : ''}`}
                  disabled={desktopBusy}
                  onClick={async () => {
                    setDesktopBusy(true);
                    setDesktopError('');
                    try {
                      const st = await desktop.switchMode({ mode: 'local' });
                      setDesktopState(st);
                      setDesktopModalOpen(false);
                    } catch (err) {
                      setDesktopError(err instanceof Error ? err.message : t.switchFailed);
                    } finally {
                      setDesktopBusy(false);
                    }
                  }}
                >
                  {t.localEmbeddedServer}
                </button>
                <button
                  type="button"
                  className={`btn ${mode === 'remote' ? 'btn-solid' : ''}`}
                  disabled={desktopBusy}
                  onClick={() =>
                    setDesktopState((prev) => (prev ? { ...prev, mode: 'remote' } : prev))
                  }
                >
                  {t.remoteTeamBunker}
                </button>
              </div>
            </div>

            {mode === 'remote' ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!remoteUrlInput.trim()) return;
                  setDesktopBusy(true);
                  setDesktopError('');
                  try {
                    const st = await desktop.switchMode({
                      mode: 'remote',
                      remoteUrl: remoteUrlInput.trim(),
                    });
                    setDesktopState(st);
                    setDesktopModalOpen(false);
                  } catch (err) {
                    setDesktopError(err instanceof Error ? err.message : t.connectionFailed);
                  } finally {
                    setDesktopBusy(false);
                  }
                }}
                style={{ marginBottom: 16 }}
              >
                <div className="field">
                  <label>{t.remoteServerUrlLabel}</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="input mono"
                      value={remoteUrlInput}
                      onChange={(e) => setRemoteUrlInput(e.target.value)}
                      placeholder="https://bunker.company.com or http://192.168.1.50:8080"
                      required
                    />
                    <button type="submit" className="btn btn-solid" disabled={desktopBusy}>
                      {desktopBusy ? t.connecting : t.connectBtn}
                    </button>
                  </div>
                </div>
              </form>
            ) : (
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: '#62626d' }}>
                  {t.localServerStatusDir}
                </div>
                <div className="mono-box" style={{ marginBottom: 8 }}>
                  {desktopState?.localUrl || 'http://127.0.0.1:8080'} | {desktopState?.dataDir || '%APPDATA%\\DevBunker\\server-data'}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void desktop.openDataDir()}
                  >
                    {t.openDataFolder}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={desktopBusy}
                    onClick={async () => {
                      setDesktopBusy(true);
                      try {
                        const st = await desktop.restartLocalServer();
                        setDesktopState(st);
                        setSysNotice(t.localServerRestarted);
                      } finally {
                        setDesktopBusy(false);
                      }
                    }}
                  >
                    {t.restartLocalServer}
                  </button>
                </div>
              </div>
            )}

            <div
              style={{
                borderTop: '1px solid var(--line)',
                paddingTop: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                marginBottom: 12,
              }}
            >
              <div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5 }}>
                  {t.autoStartTitle(desktop.platform)}
                </div>
                <div style={{ fontSize: 11, color: '#62626d' }}>
                  {t.autoStartDesc(desktop.platform)}
                </div>
              </div>
              <button
                type="button"
                className={`btn ${desktopState?.autoStart ? 'btn-tactical' : ''}`}
                onClick={async () => {
                  const next = await desktop.setAutoStart(!desktopState?.autoStart);
                  setDesktopState((prev) => (prev ? { ...prev, autoStart: next } : prev));
                }}
              >
                {desktopState?.autoStart ? t.on : t.off}
              </button>
            </div>

            <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void desktop.quitApp()}
              >
                {t.quitStopServer}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // --- Auth Gate ---
  if (!currentUser) {
    const isFirstSetup = nodeStatus && !nodeStatus.initialized;
    return (
      <div className="auth-gate" style={desktop ? { paddingTop: 56 } : undefined}>
        {desktop && (
          <header className="desktop-auth-bar desktop-drag">
            <div className="brand-mark">
              <span className="brand-sq" />
              <span>{t.desktopAuthBarTitle}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: '100%' }}>
              {renderWindowControls()}
            </div>
          </header>
        )}
        <div className="auth-frame">
          <div className="auth-frame-top">
            <span>DEVBUNKER // NODE v{nodeStatus?.version || '0.7.0'}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ color: '#4ade80' }}>
                {t.airGap}: {nodeStatus?.air_gapped ? t.onWord : t.offWord}
              </span>
              {renderLangSelect()}
            </div>
          </div>
          <div className="auth-frame-body">
            <h1 className="auth-heading">
              {isFirstSetup ? t.initBunkerTitle : t.authTitle}
            </h1>
            <p className="auth-desc">
              {isFirstSetup ? t.initBunkerDesc : t.authDesc}
            </p>

            {!isFirstSetup && (
              <div className="seg-bar">
                <button
                  type="button"
                  className={`seg-btn ${authMode === 'login' ? 'active' : ''}`}
                  onClick={() => setAuthMode('login')}
                >
                  {t.tabSignIn}
                </button>
                <button
                  type="button"
                  className={`seg-btn ${authMode === 'register' ? 'active' : ''}`}
                  onClick={() => setAuthMode('register')}
                >
                  {t.tabJoinInvite}
                </button>
              </div>
            )}

            {authError && <div className="alert-err">[ERR] {authError}</div>}

            <form onSubmit={handleAuthSubmit}>
              <div className="field">
                <label>{t.handleLabel}</label>
                <input
                  className="input mono"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="alex"
                  required
                />
              </div>

              {authMode === 'register' && (
                <div className="field">
                  <label>{t.displayNameLabel}</label>
                  <input
                    className="input"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Alex"
                  />
                </div>
              )}

              <div className="field">
                <label>{t.passphraseLabel}</label>
                <input
                  type="password"
                  className="input mono"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t.min8Chars}
                  required
                />
              </div>

              {authMode === 'register' &&
                !isFirstSetup &&
                nodeStatus?.registration_mode === 'invite_only' && (
                  <div className="field">
                    <label>{t.inviteTokenLabel}</label>
                    <input
                      className="input mono"
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder="BUNKER-XXXXXXXX"
                      required
                    />
                  </div>
                )}

              <button
                type="submit"
                className="btn btn-solid"
                style={{ width: '100%', padding: '10px', marginTop: 4 }}
                disabled={authBusy}
              >
                {authBusy
                  ? t.derivingKeys
                  : isFirstSetup
                  ? t.provisionOwnerBtn
                  : authMode === 'login'
                  ? t.unlockSessionBtn
                  : t.verifyJoinBtn}
              </button>
            </form>

            {identity && (
              <div style={{ marginTop: 18 }}>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: '#62626d' }}>
                  {t.deviceFingerprintLabel}
                </div>
                <div className="mono-box">{identity.fingerprint}</div>
              </div>
            )}

            <div style={{ marginTop: 14 }}>
              <button
                type="button"
                className="btn"
                style={{ width: '100%', fontSize: 10.5 }}
                onClick={() => setAuthVaultOpen((v) => !v)}
              >
                {t.authRestoreVaultToggle}
              </button>
              {authVaultOpen && (
                <div style={{ marginTop: 10, padding: 10, border: '1px solid var(--line)', background: 'var(--bg-0)' }}>
                  <input
                    ref={vaultFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={handleVaultFileSelected}
                  />
                  <div style={{ fontSize: 11, color: '#9e9ea9', marginBottom: 8 }}>
                    {t.vaultImportDesc}
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => vaultFileInputRef.current?.click()}
                    >
                      {vaultImportName ? t.vaultFileSelected(vaultImportName) : t.chooseVaultFileBtn}
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      type="password"
                      className="input mono"
                      placeholder={t.vaultPassPlaceholder}
                      value={vaultImportPass}
                      onChange={(e) => setVaultImportPass(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-tactical"
                      disabled={vaultImportBusy || !vaultImportJson}
                      onClick={() => void handleImportBackup()}
                    >
                      {t.importVaultBtn}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
        {renderDesktopModal()}
      </div>
    );
  }

  // --- Main Tactical Shell ---
  return (
    <div className="app-shell">
      {/* Top Global Command Bar */}
      <header className={`topbar ${desktop ? 'desktop-drag' : ''}`}>
        <div className="topbar-left">
          <div className="brand-mark">
            <span className="brand-sq" />
            <span>DEVBUNKER</span>
          </div>
          <nav className="nav-tabs">
            <button
              type="button"
              className={`nav-tab ${activeTab === 'messenger' ? 'active' : ''}`}
              onClick={() => setActiveTab('messenger')}
            >
              {t.tabMessenger}
            </button>
            <button
              type="button"
              className={`nav-tab ${activeTab === 'forge' ? 'active' : ''}`}
              onClick={() => setActiveTab('forge')}
            >
              {t.tabGitForge(repos.length)}
            </button>
            <button
              type="button"
              className={`nav-tab ${activeTab === 'access' ? 'active' : ''}`}
              onClick={() => setActiveTab('access')}
            >
              {t.tabAccessSsh}
            </button>
          </nav>
        </div>

        <div className="topbar-right">
          <button
            type="button"
            className="btn"
            style={{ padding: '3px 7px', fontSize: 10.5 }}
            onClick={() => {
              setCmdOpen(true);
              setCmdQuery('');
              setCmdSelectedIdx(0);
            }}
          >
            {t.cmdPaletteBtn}
          </button>
          <span className="tag tag-ok">E2EE // AES-256-GCM</span>
          <span>DB:{(nodeStatus?.database_driver || 'sqlite').toUpperCase()}</span>
          <span>SSH::{nodeStatus?.git_ssh_port || 2222}</span>
          <span style={{ color: '#ededf0' }}>@{currentUser.username}</span>
          {renderLangSelect()}
          <button type="button" className="btn" style={{ padding: '3px 8px' }} onClick={handleLogout}>
            {t.lockBtn}
          </button>
          {renderWindowControls()}
        </div>
      </header>

      {/* Tab 01: Code-Native E2EE Messenger */}
      {activeTab === 'messenger' && (
        <div className="messenger-grid">
          <aside className="left-rail">
            <div className="rail-block">
              <div className="rail-head">
                <span>{t.channelsHead(channels.length)}</span>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '2px 6px', fontSize: 10 }}
                  onClick={() => setNewChannelOpen((v) => !v)}
                >
                  {t.newBtn}
                </button>
              </div>

              {newChannelOpen && (
                <form onSubmit={handleCreateChannel} style={{ marginBottom: 10 }}>
                  <input
                    className="input mono"
                    style={{ marginBottom: 6 }}
                    placeholder={t.channelSlugPlaceholder}
                    value={newChannelSlug}
                    onChange={(e) => setNewChannelSlug(e.target.value)}
                    required
                  />
                  <input
                    className="input"
                    style={{ marginBottom: 6 }}
                    placeholder={t.topicPlaceholder}
                    value={newChannelTopic}
                    onChange={(e) => setNewChannelTopic(e.target.value)}
                  />
                  <select
                    className="input mono"
                    style={{ marginBottom: 6 }}
                    value={newChannelKind}
                    onChange={(e) => setNewChannelKind(e.target.value as 'team' | 'repo')}
                  >
                    <option value="repo">{t.typeRepoChannel}</option>
                    <option value="team">{t.typeTeamChannel}</option>
                  </select>
                  <button type="submit" className="btn btn-solid" style={{ width: '100%' }}>
                    {t.createChannelBtn}
                  </button>
                </form>
              )}

              {channels.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  className={`nav-row ${ch.id === activeChannelId ? 'active' : ''}`}
                  onClick={() => setActiveChannelId(ch.id)}
                >
                  <span>
                    {ch.kind === 'repo' ? 'git/' : '#'}
                    {ch.slug}
                  </span>
                  <span style={{ fontSize: 10, color: '#62626d' }}>E{ch.current_epoch}</span>
                </button>
              ))}
            </div>

            <div className="rail-block">
              <div className="rail-head">
                <span>{t.gitReposHead}</span>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '2px 6px', fontSize: 10 }}
                  onClick={() => {
                    setNewRepoOpen(true);
                    setActiveTab('forge');
                  }}
                >
                  {t.plusRepoBtn}
                </button>
              </div>
              {repos.length === 0 && (
                <div style={{ fontSize: 11, color: '#62626d', padding: '2px 4px' }}>
                  {t.noBareReposYet}
                </div>
              )}
              {repos.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className="nav-row"
                  onClick={() => {
                    setActiveRepoSlug(r.slug);
                    setActiveRef(r.default_branch || 'main');
                    setActiveTab('forge');
                  }}
                >
                  <span>{r.slug}.git</span>
                  <span style={{ fontSize: 10, color: '#eab308' }}>
                    {r.head_commit?.short_sha || t.emptyTag}
                  </span>
                </button>
              ))}
            </div>

            <div className="rail-block" style={{ borderBottom: 'none' }}>
              <div className="rail-head">
                <span>{t.rosterHead(users.length)}</span>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '2px 6px', fontSize: 10 }}
                  onClick={handleGenerateInvite}
                >
                  {t.plusInviteBtn}
                </button>
              </div>
              {latestInvite && (
                <div className="mono-box" style={{ marginBottom: 8, color: '#4ade80' }}>
                  {t.tokenPrefix}: {latestInvite}
                </div>
              )}
              {users.map((u) => {
                const isRevoked = u.role === 'revoked';
                return (
                  <div key={u.id} className="member-item" style={isRevoked ? { opacity: 0.45 } : undefined}>
                    <span>
                      <span className={`status-led ${!isRevoked && onlineUserIds.includes(u.id) ? 'on' : ''}`} />
                      @{u.username}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <span style={{ color: isRevoked ? '#f87171' : '#62626d', fontSize: 10 }}>
                        {isRevoked ? t.revokedTag : u.role.toUpperCase()}
                      </span>
                      {currentUser.role === 'owner' &&
                        u.id !== currentUser.id &&
                        u.role !== 'owner' &&
                        !isRevoked && (
                          <button
                            type="button"
                            className="btn btn-danger"
                            style={{ padding: '1px 5px', fontSize: 9.5 }}
                            onClick={() => void handleRevokeUser(u)}
                          >
                            {t.revokeMemberBtn}
                          </button>
                        )}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>

          {/* Center Stream */}
          <main className="stream-col">
            <div className="stream-header">
              <div className="stream-title">
                <h2>
                  {activeChannel ? `// ${activeChannel.slug}` : t.selectChannel}
                </h2>
                <span className="stream-topic">{activeChannel?.topic}</span>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {linkedRepoForChannel && (
                  <button
                    type="button"
                    className="btn btn-tactical"
                    onClick={() => {
                      setActiveRepoSlug(linkedRepoForChannel.slug);
                      setActiveTab('forge');
                    }}
                  >
                    {t.repoBtn(linkedRepoForChannel.slug)}
                  </button>
                )}
                <span className="tag">{t.epochBadge(activeChannel?.current_epoch || 1)}</span>
                {activeChannel && (
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '2px 8px', fontSize: 10.5 }}
                    disabled={rotatingEpoch}
                    onClick={() => void handleRotateActiveChannel()}
                  >
                    {rotatingEpoch ? t.rotatingKeyBtn : t.rotateKeyBtn}
                  </button>
                )}
              </div>
            </div>

            <div className="stream-log">
              {messages.length === 0 && (
                <div style={{ padding: '28px 20px', fontFamily: 'var(--font-mono)', color: '#62626d', fontSize: 12 }}>
                  {t.channelReadyHint}
                </div>
              )}

              {messages.map((item) => {
                const msgId = item.wire.id;
                const showRaw = Boolean(expandedCipherIds[msgId]);
                const code = item.decrypted?.code;
                const sync = item.decrypted?.gitSync;
                const prEv = item.decrypted?.prEvent;
                const replyTo = item.decrypted?.replyTo;
                const isDiff =
                  Boolean(code) &&
                  (code!.language === 'diff' ||
                    code!.filename.endsWith('.diff') ||
                    code!.filename.endsWith('.patch'));
                const timeStr = new Date(item.wire.created_at).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                  hour12: false,
                });

                return (
                  <div
                    key={msgId}
                    id={`msg-${msgId}`}
                    className={`log-entry ${highlightMsgId === msgId ? 'msg-highlight' : ''}`}
                  >
                    <div className="log-head">
                      <div className="log-sender">
                        <span className="log-time">{timeStr}</span>
                        <span className="log-handle">@{item.wire.sender_username}</span>
                        {item.signatureVerified && (
                          <span style={{ color: '#4ade80', fontSize: 10 }}>[SIG:OK]</span>
                        )}
                      </div>
                      <div className="log-actions">
                        <span style={{ color: '#62626d', fontSize: 10.5 }}>
                          SEQ:{item.wire.seq_id}
                        </span>
                        {item.decrypted && (
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: '1px 6px', fontSize: 10 }}
                            onClick={() =>
                              setReplyTarget({
                                msgId,
                                seqId: item.wire.seq_id,
                                senderUsername: item.wire.sender_username,
                                excerpt: (
                                  item.decrypted?.text ||
                                  item.decrypted?.code?.filename ||
                                  item.decrypted?.media?.filename ||
                                  item.decrypted?.gitSync?.subject ||
                                  'message'
                                ).slice(0, 80),
                              })
                            }
                          >
                            {t.replyBtn}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '1px 6px', fontSize: 10 }}
                          onClick={() =>
                            setExpandedCipherIds((prev) => ({ ...prev, [msgId]: !prev[msgId] }))
                          }
                        >
                          {showRaw ? t.hideRawBtn : t.rawBtn}
                        </button>
                      </div>
                    </div>

                    {item.decryptError ? (
                      <div className="log-body" style={{ color: '#f87171', fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                        {t.decryptErrPrefix}: {item.decryptError}
                      </div>
                    ) : (
                      <>
                        {replyTo && (
                          <div
                            className="reply-quote"
                            onClick={() => jumpToMessage(replyTo.msgId)}
                          >
                            <span style={{ color: '#4ade80', fontWeight: 700 }}>
                              @{replyTo.senderUsername} (SEQ:{replyTo.seqId})
                            </span>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {replyTo.excerpt}
                            </span>
                          </div>
                        )}

                        {item.decrypted?.text && (
                          <div className="log-body">{item.decrypted.text}</div>
                        )}

                        {item.decrypted?.media && (
                          <MediaAttachmentView
                            media={item.decrypted.media}
                            t={t}
                            loadUrl={decryptMediaToURL}
                            onZoomImage={(u) => setLightboxUrl(u)}
                          />
                        )}

                        {code && (
                          <div className="code-frame">
                            <div className="code-bar">
                              <span>
                                <strong>{code.filename}</strong>{' '}
                                <span style={{ color: '#62626d' }}>[{code.language}]</span>
                              </span>
                              <div style={{ display: 'flex', gap: 6 }}>
                                <button
                                  type="button"
                                  className="btn"
                                  style={{ padding: '2px 8px', fontSize: 10.5 }}
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(code.content);
                                    setSysNotice(t.statusSnippetCopied);
                                  }}
                                >
                                  {t.copyBtn}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-tactical"
                                  style={{ padding: '2px 9px', fontSize: 10.5 }}
                                  onClick={() => openPushDrawer(msgId, code)}
                                >
                                  {t.pushToRepoBtn}
                                </button>
                              </div>
                            </div>

                            {renderMonospaceCodeBlock(code.content, isDiff)}

                            {pushDrawerMsgId === msgId && (
                              <div className="push-drawer">
                                <div>
                                  <label style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: '#9e9ea9' }}>
                                    {t.targetRepoLabel}
                                  </label>
                                  {repos.length > 0 ? (
                                    <select
                                      className="input mono"
                                      value={pushRepoSlug}
                                      onChange={(e) => setPushRepoSlug(e.target.value)}
                                    >
                                      {repos.map((r) => (
                                        <option key={r.id} value={r.slug}>
                                          {r.slug}.git
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <input
                                      className="input mono"
                                      placeholder={t.autoInitPlaceholder}
                                      value={pushRepoSlug}
                                      onChange={(e) => setPushRepoSlug(e.target.value)}
                                    />
                                  )}
                                </div>

                                <div>
                                  <label style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: '#9e9ea9' }}>
                                    {t.branchAndModeLabel}
                                  </label>
                                  <div style={{ display: 'flex', gap: 4 }}>
                                    <input
                                      className="input mono"
                                      value={pushBranch}
                                      onChange={(e) => setPushBranch(e.target.value)}
                                      placeholder="main"
                                    />
                                    <select
                                      className="input mono"
                                      style={{ width: 92 }}
                                      value={pushMode}
                                      onChange={(e) => setPushMode(e.target.value as 'file' | 'patch')}
                                    >
                                      <option value="file">{t.modeFile}</option>
                                      <option value="patch">{t.modePatch}</option>
                                    </select>
                                  </div>
                                </div>

                                <div>
                                  <label style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: '#9e9ea9' }}>
                                    {pushMode === 'file' ? t.repoFilePathLabel : t.unifiedGitApplyLabel}
                                  </label>
                                  <input
                                    className="input mono"
                                    disabled={pushMode === 'patch'}
                                    value={pushMode === 'file' ? pushFilePath : t.pathsFromDiff}
                                    onChange={(e) => setPushFilePath(e.target.value)}
                                  />
                                </div>

                                <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8 }}>
                                  <input
                                    className="input mono"
                                    placeholder={t.commitMsgPlaceholder}
                                    value={pushCommitMsg}
                                    onChange={(e) => setPushCommitMsg(e.target.value)}
                                  />
                                  <button
                                    type="button"
                                    className="btn btn-solid"
                                    disabled={pushBusy}
                                    onClick={() => void handlePushCodeToRepo(code)}
                                  >
                                    {pushBusy ? t.committingBtn : t.commitAndSyncBtn}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {sync && (
                          <div className="git-sync-banner">
                            <div>
                              <span style={{ color: '#facc15', fontWeight: 700 }}>
                                [GIT // SYNC]
                              </span>{' '}
                              <span>
                                {sync.repoSlug}.git ({sync.branch}) @{' '}
                                <strong>{sync.shortSha}</strong> - {sync.subject}
                              </span>
                            </div>
                            <button
                              type="button"
                              className="btn"
                              onClick={() =>
                                void inspectCommitInForge(sync.repoSlug, sync.sha, sync.branch)
                              }
                            >
                              {t.inspectDiffBtn}
                            </button>
                          </div>
                        )}

                        {prEv && (
                          <div className="pr-banner">
                            <div>
                              <span style={{ color: '#4ade80', fontWeight: 700 }}>
                                [GIT // PR #{prEv.prNumber}]
                              </span>{' '}
                              <span>
                                {prEv.repoSlug}.git ({prEv.sourceBranch} -&gt; {prEv.targetBranch}) -{' '}
                                <strong>{prEv.title}</strong> [{t.prStatusLabel(prEv.status)}
                                {prEv.mergeShortSha ? ` @ ${prEv.mergeShortSha}` : ''}]
                              </span>
                            </div>
                            <button
                              type="button"
                              className="btn"
                              onClick={() => void inspectPrInForge(prEv.repoSlug, prEv.prId)}
                            >
                              {t.inspectPrBtn}
                            </button>
                          </div>
                        )}
                      </>
                    )}

                    {showRaw && (
                      <div className="cipher-dump">
                        <div>{t.ciphertextLabel}: {item.wire.ciphertext_envelope}</div>
                        <div style={{ marginTop: 4 }}>
                          {t.signatureLabel}: {item.wire.signature_b64}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              <div ref={msgEndRef} />
            </div>

            <form className="composer-dock" onSubmit={handleSendMessage}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*,audio/*,*/*"
                style={{ display: 'none' }}
                onChange={handleFileSelected}
              />

              {uploadStatus && <div className="upload-bar">[E2EE] {uploadStatus}</div>}

              {replyTarget && (
                <div className="reply-preview-bar">
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {t.replyingTo(replyTarget.senderUsername, replyTarget.seqId)} - {replyTarget.excerpt}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '1px 6px', fontSize: 10 }}
                    onClick={() => setReplyTarget(null)}
                  >
                    X
                  </button>
                </div>
              )}

              {recording && (
                <div className="rec-dock">
                  <div style={{ display: 'flex', alignItems: 'center', fontFamily: 'var(--font-mono)', fontSize: 11.5 }}>
                    <span className="rec-dot" />
                    <span>{t.recPrefix} {formatDuration(recSeconds)}</span>
                  </div>
                  <div className="wave-bars" style={{ maxWidth: 320 }}>
                    {recBars.map((h, i) => (
                      <div
                        key={i}
                        className="wave-bar played"
                        style={{ height: `${Math.max(15, h)}%` }}
                      />
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => stopVoiceRecording(false)}
                    >
                      {t.cancelBtn}
                    </button>
                    <button
                      type="button"
                      className="btn btn-tactical"
                      onClick={() => stopVoiceRecording(true)}
                    >
                      {t.sendVoiceBtn}
                    </button>
                  </div>
                </div>
              )}

              {attachCodeOpen && (
                <div className="snippet-dock">
                  <div className="snippet-controls">
                    <input
                      className="input mono"
                      style={{ maxWidth: 240 }}
                      value={codeFilename}
                      onChange={(e) => setCodeFilename(e.target.value)}
                      placeholder="pkg/server/router.go"
                    />
                    <select
                      className="input mono"
                      style={{ maxWidth: 130 }}
                      value={codeLang}
                      onChange={(e) => setCodeLang(e.target.value)}
                    >
                      {CODE_LANGUAGES.map((l) => (
                        <option key={l} value={l}>
                          {l.toUpperCase()}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setAttachCodeOpen(false)}
                    >
                      {t.close}
                    </button>
                  </div>
                  <textarea
                    className="input mono"
                    style={{ minHeight: 110, resize: 'vertical' }}
                    placeholder={t.pasteCodePlaceholder}
                    value={codeContent}
                    onChange={(e) => setCodeContent(e.target.value)}
                  />
                </div>
              )}

              <div className="composer-bar">
                <button
                  type="button"
                  className={`btn ${attachCodeOpen ? 'btn-tactical' : ''}`}
                  style={{ height: 38 }}
                  onClick={() => setAttachCodeOpen((v) => !v)}
                >
                  {attachCodeOpen ? t.codeBtnClose : t.codeBtnOpen}
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ height: 38 }}
                  disabled={sending || recording}
                  title={t.mediaBtnTooltip}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {t.mediaBtn}
                </button>
                <button
                  type="button"
                  className={`btn ${recording ? 'btn-danger' : ''}`}
                  style={{ height: 38 }}
                  disabled={sending}
                  title={t.micBtnTooltip}
                  onClick={() => {
                    if (recording) stopVoiceRecording(true);
                    else void startVoiceRecording();
                  }}
                >
                  {recording ? t.stopBtn : t.micBtn}
                </button>
                <textarea
                  className="composer-input"
                  placeholder={t.composerPlaceholder(activeChannel?.slug || 'channel')}
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  onPaste={handleComposerPaste}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendMessage(e as unknown as FormEvent);
                    }
                  }}
                />
                <button
                  type="submit"
                  className="btn btn-solid"
                  style={{ height: 38, padding: '0 16px' }}
                  disabled={sending}
                >
                  {sending ? t.encryptingBtn : t.sendBtn}
                </button>
              </div>
            </form>
          </main>

          {/* Right Telemetry & Crypto Inspector */}
          <aside className="right-rail">
            <div className="rail-block">
              <div className="rail-head">
                <span>{t.nodeTelemetryHead}</span>
              </div>
              <table className="spec-table">
                <tbody>
                  <tr>
                    <td>{t.specVersion}</td>
                    <td>v{nodeStatus?.version}</td>
                  </tr>
                  <tr>
                    <td>{t.specDbDriver}</td>
                    <td style={{ color: '#4ade80' }}>{nodeStatus?.database_driver}</td>
                  </tr>
                  <tr>
                    <td>{t.specMediaStore}</td>
                    <td>{nodeStatus?.media_driver}</td>
                  </tr>
                  <tr>
                    <td>{t.specRepos}</td>
                    <td>{repos.length}</td>
                  </tr>
                  <tr>
                    <td>{t.specCiphertexts}</td>
                    <td>{nodeStatus?.encrypted_messages ?? 0}</td>
                  </tr>
                  <tr>
                    <td>{t.specHeapMem}</td>
                    <td>{(nodeStatus?.memory_alloc_mb ?? 0).toFixed(1)} MB</td>
                  </tr>
                  <tr>
                    <td>{t.specOutbound}</td>
                    <td style={{ color: '#facc15' }}>{t.airGapZeroKb}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="rail-block" style={{ borderBottom: 'none' }}>
              <div className="rail-head">
                <span>{t.verifiedEndpointsHead(channelDevices.length)}</span>
              </div>
              {channelDevices.map((d) => (
                <div key={d.id} style={{ marginBottom: 8 }}>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                    @{d.username || 'user'}{' '}
                    <span style={{ color: '#62626d' }}>[{d.label}]</span>
                  </div>
                  <div className="mono-box">{d.fingerprint}</div>
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}

      {/* Tab 02: Local Git Forge */}
      {activeTab === 'forge' && (
        <div className="forge-grid">
          <aside className="left-rail">
            <div className="rail-block" style={{ borderBottom: 'none' }}>
              <div className="rail-head">
                <span>{t.bareReposHead}</span>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '2px 6px', fontSize: 10 }}
                  onClick={() => setNewRepoOpen((v) => !v)}
                >
                  {t.newBtn}
                </button>
              </div>

              {newRepoOpen && (
                <form onSubmit={handleCreateRepo} style={{ marginBottom: 12 }}>
                  <input
                    className="input mono"
                    style={{ marginBottom: 6 }}
                    placeholder={t.repoSlugPlaceholder}
                    value={newRepoSlug}
                    onChange={(e) => setNewRepoSlug(e.target.value)}
                    required
                  />
                  <input
                    className="input"
                    style={{ marginBottom: 6 }}
                    placeholder={t.descPlaceholder}
                    value={newRepoDesc}
                    onChange={(e) => setNewRepoDesc(e.target.value)}
                  />
                  <button type="submit" className="btn btn-solid" style={{ width: '100%' }}>
                    {t.initBareRepoBtn}
                  </button>
                </form>
              )}

              {repos.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`nav-row ${r.slug === activeRepoSlug ? 'active' : ''}`}
                  onClick={() => {
                    setActiveRepoSlug(r.slug);
                    setActiveRef(r.default_branch || 'main');
                    setTreePath('');
                    setViewingBlob(null);
                    setSelectedCommit(null);
                  }}
                >
                  <span>{r.slug}.git</span>
                  <span style={{ fontSize: 10, color: '#eab308' }}>
                    {r.head_commit?.short_sha || t.initTag}
                  </span>
                </button>
              ))}
            </div>
          </aside>

          <main className="forge-main">
            {!activeRepo ? (
              <div style={{ fontFamily: 'var(--font-mono)', color: '#62626d' }}>
                {t.noRepoSelected}
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <h2 style={{ fontFamily: 'var(--font-mono)', fontSize: 18 }}>
                      repo // {activeRepo.slug}.git
                    </h2>
                    <div style={{ color: '#9e9ea9', fontSize: 12.5, marginTop: 3 }}>
                      {activeRepo.description || t.defaultRepoDesc}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {activeRepo.linked_channel_id && (
                      <button
                        type="button"
                        className="btn btn-tactical"
                        onClick={() => {
                          setActiveChannelId(activeRepo.linked_channel_id);
                          setActiveTab('messenger');
                        }}
                      >
                        {t.openE2eeChannelBtn}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-solid"
                      onClick={() => setForgeSubView('newfile')}
                    >
                      {t.plusCommitFileBtn}
                    </button>
                  </div>
                </div>

                {/* Clone URLs */}
                <div className="clone-strip">
                  <div className="clone-box">
                    <div className="clone-label">{t.smartHttpLabel}</div>
                    <div className="clone-cmd">
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        git clone {activeRepo.http_clone_url}
                      </span>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '2px 7px', fontSize: 10 }}
                        onClick={() => {
                          void navigator.clipboard?.writeText(`git clone ${activeRepo.http_clone_url}`);
                          setSysNotice(t.statusHttpCopied);
                        }}
                      >
                        {t.copyBtn}
                      </button>
                    </div>
                  </div>
                  <div className="clone-box">
                    <div className="clone-label">{t.builtInSshLabel}</div>
                    <div className="clone-cmd">
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        git clone {activeRepo.ssh_clone_url}
                      </span>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '2px 7px', fontSize: 10 }}
                        onClick={() => {
                          void navigator.clipboard?.writeText(`git clone ${activeRepo.ssh_clone_url}`);
                          setSysNotice(t.statusSshCopied);
                        }}
                      >
                        {t.copyBtn}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Branch & Subview Controls */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className={`btn ${forgeSubView === 'tree' ? 'btn-solid' : ''}`}
                      onClick={() => {
                        setForgeSubView('tree');
                        setSelectedCommit(null);
                      }}
                    >
                      {t.filesAndTreeBtn}
                    </button>
                    <button
                      type="button"
                      className={`btn ${forgeSubView === 'commits' ? 'btn-solid' : ''}`}
                      onClick={() => {
                        setForgeSubView('commits');
                        setSelectedCommit(null);
                      }}
                    >
                      {t.commitsBtn(repoCommits.length)}
                    </button>
                    <button
                      type="button"
                      className={`btn ${forgeSubView === 'pulls' ? 'btn-solid' : ''}`}
                      onClick={() => {
                        setForgeSubView('pulls');
                        setSelectedCommit(null);
                      }}
                    >
                      {t.pullRequestsBtn(repoPulls.length)}
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: '#62626d' }}>
                      {t.branchLabel}
                    </span>
                    <select
                      className="input mono"
                      style={{ width: 160, padding: '5px 8px' }}
                      value={activeRef}
                      onChange={(e) => {
                        setActiveRef(e.target.value);
                        setTreePath('');
                        setViewingBlob(null);
                      }}
                    >
                      {(activeRepo.branches.length > 0
                        ? activeRepo.branches
                        : [{ name: activeRepo.default_branch || 'main', short_sha: '', updated_at: 0 }]
                      ).map((b) => (
                        <option key={b.name} value={b.name}>
                          {b.name} {b.short_sha ? `(${b.short_sha})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Subview: Direct Web File Commit */}
                {forgeSubView === 'newfile' && (
                  <form onSubmit={handleWebDirectCommit} className="code-frame" style={{ marginLeft: 0, padding: 14 }}>
                    <div className="field">
                      <label>{t.filePathInRepoLabel(activeRepo.slug, activeRef)}</label>
                      <input
                        className="input mono"
                        value={webCommitPath}
                        onChange={(e) => setWebCommitPath(e.target.value)}
                        required
                      />
                    </div>
                    <div className="field">
                      <label>{t.fileContentsLabel}</label>
                      <textarea
                        className="input mono"
                        style={{ minHeight: 200, resize: 'vertical' }}
                        value={webCommitContent}
                        onChange={(e) => setWebCommitContent(e.target.value)}
                        required
                      />
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        className="input mono"
                        value={webCommitMsg}
                        onChange={(e) => setWebCommitMsg(e.target.value)}
                        placeholder={t.commitMsgPlaceholder}
                        required
                      />
                      <button type="submit" className="btn btn-solid">
                        {t.commitToBranchBtn(activeRef)}
                      </button>
                    </div>
                  </form>
                )}

                {/* Subview: Tree & Blob */}
                {forgeSubView === 'tree' && (
                  <>
                    {treePath && (
                      <div style={{ marginBottom: 8, fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() => {
                            setTreePath('');
                            setViewingBlob(null);
                          }}
                        >
                          {activeRepo.slug}
                        </button>
                        {' / '}
                        <span>{treePath}</span>
                      </div>
                    )}

                    {viewingBlob ? (
                      <div className="code-frame" style={{ marginLeft: 0 }}>
                        <div className="code-bar">
                          <span>{viewingBlob.path}</span>
                          <button
                            type="button"
                            className="btn"
                            onClick={() => setViewingBlob(null)}
                          >
                            {t.backToTreeBtn}
                          </button>
                        </div>
                        {renderMonospaceCodeBlock(viewingBlob.content, false)}
                      </div>
                    ) : treeEntries.length === 0 ? (
                      <div style={{ padding: 20, border: '1px solid var(--line)', fontFamily: 'var(--font-mono)', fontSize: 12, color: '#9e9ea9' }}>
                        {t.emptyBranchHintPrefix} <strong>{activeRef}</strong> {t.emptyBranchHintMiddle}{' '}
                        <code>git push</code>
                        {t.emptyBranchHintOr} <strong>{t.plusCommitFileBtn}</strong>{' '}
                        {t.emptyBranchHintSuffix}
                      </div>
                    ) : (
                      <table className="tree-table">
                        <thead>
                          <tr>
                            <th>{t.colType}</th>
                            <th>{t.colName}</th>
                            <th>{t.colMode}</th>
                            <th style={{ textAlign: 'right' }}>{t.colSize}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {treeEntries.map((entry) => (
                            <tr key={entry.path}>
                              <td style={{ width: 64, color: entry.type === 'tree' ? '#facc15' : '#62626d' }}>
                                {entry.type === 'tree' ? t.dirTag : t.fileTag}
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="link-btn"
                                  onClick={() => void handleOpenTreeEntry(entry)}
                                >
                                  {entry.name}
                                  {entry.type === 'tree' ? '/' : ''}
                                </button>
                              </td>
                              <td style={{ width: 90, color: '#62626d' }}>{entry.mode}</td>
                              <td style={{ width: 100, textAlign: 'right', color: '#9e9ea9' }}>
                                {entry.type === 'blob' ? `${entry.size} B` : '-'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </>
                )}

                {/* Subview: Commits & Unified Diff */}
                {forgeSubView === 'commits' && (
                  <>
                    {selectedCommit ? (
                      <div className="code-frame" style={{ marginLeft: 0 }}>
                        <div className="code-bar">
                          <div>
                            <strong style={{ color: '#facc15' }}>{selectedCommit.short_sha}</strong>{' '}
                            - {selectedCommit.subject} ({t.byAuthor(selectedCommit.author_name)})
                          </div>
                          <button
                            type="button"
                            className="btn"
                            onClick={() => setSelectedCommit(null)}
                          >
                            {t.allCommitsBtn}
                          </button>
                        </div>
                        {renderMonospaceCodeBlock(selectedCommit.patch || t.emptyDiff, true)}
                      </div>
                    ) : (
                      <table className="tree-table">
                        <thead>
                          <tr>
                            <th>{t.colSha}</th>
                            <th>{t.colSubject}</th>
                            <th>{t.colAuthor}</th>
                            <th style={{ textAlign: 'right' }}>{t.colTime}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {repoCommits.map((c) => (
                            <tr key={c.sha}>
                              <td style={{ width: 95 }}>
                                <button
                                  type="button"
                                  className="link-btn"
                                  style={{ color: '#facc15' }}
                                  onClick={() =>
                                    void inspectCommitInForge(activeRepo.slug, c.sha, activeRef)
                                  }
                                >
                                  {c.short_sha}
                                </button>
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="link-btn"
                                  onClick={() =>
                                    void inspectCommitInForge(activeRepo.slug, c.sha, activeRef)
                                  }
                                >
                                  {c.subject}
                                </button>
                              </td>
                              <td style={{ width: 150, color: '#9e9ea9' }}>{c.author_name}</td>
                              <td style={{ width: 160, textAlign: 'right', color: '#62626d' }}>
                                {new Date(c.timestamp * 1000).toLocaleString()}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </>
                )}

                {/* Subview: Local Pull Requests & Bare 3-Way Merge */}
                {forgeSubView === 'pulls' && (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          className="btn btn-tactical"
                          onClick={() => {
                            const nextOpen = !newPrOpen;
                            setNewPrOpen(nextOpen);
                            if (nextOpen) {
                              const target = activeRepo.default_branch || 'main';
                              const other = activeRepo.branches.find((b) => b.name !== target);
                              setNewPrTarget(target);
                              setNewPrSource(other ? other.name : activeRepo.branches[0]?.name || '');
                            }
                          }}
                        >
                          {t.newPrBtn}
                        </button>
                        {selectedPrDetail && (
                          <button
                            type="button"
                            className="btn"
                            onClick={() => setSelectedPrDetail(null)}
                          >
                            {t.allPrsBtn}
                          </button>
                        )}
                      </div>
                    </div>

                    {newPrOpen && (
                      <form onSubmit={handleCreatePullRequest} className="code-frame" style={{ marginLeft: 0, marginBottom: 14, padding: 14 }}>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, fontWeight: 700, marginBottom: 10 }}>
                          {t.createPrTitle}
                        </div>
                        {activeRepo.branches.length < 2 && (
                          <div style={{ marginBottom: 10, fontFamily: 'var(--font-mono)', fontSize: 11, color: '#facc15' }}>
                            {t.needTwoBranchesHint}
                          </div>
                        )}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                          <div className="field">
                            <label>{t.sourceBranchLabel}</label>
                            <select
                              className="input mono"
                              value={newPrSource}
                              onChange={(e) => setNewPrSource(e.target.value)}
                              required
                            >
                              {activeRepo.branches.map((b) => (
                                <option key={b.name} value={b.name}>
                                  {b.name} ({b.short_sha})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="field">
                            <label>{t.targetBranchLabel}</label>
                            <select
                              className="input mono"
                              value={newPrTarget}
                              onChange={(e) => setNewPrTarget(e.target.value)}
                              required
                            >
                              {activeRepo.branches.map((b) => (
                                <option key={b.name} value={b.name}>
                                  {b.name} ({b.short_sha})
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                        <div className="field">
                          <input
                            className="input mono"
                            placeholder={t.prTitlePlaceholder}
                            value={newPrTitle}
                            onChange={(e) => setNewPrTitle(e.target.value)}
                            required
                          />
                        </div>
                        <div className="field">
                          <textarea
                            className="input"
                            style={{ minHeight: 72, resize: 'vertical' }}
                            placeholder={t.prDescPlaceholder}
                            value={newPrDesc}
                            onChange={(e) => setNewPrDesc(e.target.value)}
                          />
                        </div>
                        <button
                          type="submit"
                          className="btn btn-solid"
                          disabled={prBusy || activeRepo.branches.length < 2}
                        >
                          {t.openPrBtn}
                        </button>
                      </form>
                    )}

                    {selectedPrDetail ? (
                      <div className="code-frame" style={{ marginLeft: 0 }}>
                        <div className="code-bar">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <span className={`tag pr-status-${selectedPrDetail.pull.status}`}>
                              {t.prStatusLabel(selectedPrDetail.pull.status)}
                            </span>
                            <strong>
                              #{selectedPrDetail.pull.number} {selectedPrDetail.pull.title}
                            </strong>
                            <span style={{ color: '#9e9ea9' }}>
                              ({selectedPrDetail.pull.source_branch} -&gt; {selectedPrDetail.pull.target_branch})
                            </span>
                            {selectedPrDetail.diff && (
                              <span style={{ color: '#4ade80' }}>
                                [{t.prCommitsCount(selectedPrDetail.diff.ahead_count)}]
                              </span>
                            )}
                          </div>
                          <div style={{ display: 'flex', gap: 6 }}>
                            {selectedPrDetail.pull.status === 'open' && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-tactical"
                                  disabled={prBusy}
                                  onClick={() => void handleMergePullRequest(selectedPrDetail.pull)}
                                >
                                  {prBusy ? t.mergingPrBtn : t.mergePrBtn}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger"
                                  disabled={prBusy}
                                  onClick={() => void handleClosePullRequest(selectedPrDetail.pull)}
                                >
                                  {t.closePrBtn}
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              className="btn"
                              onClick={() => setSelectedPrDetail(null)}
                            >
                              {t.allPrsBtn}
                            </button>
                          </div>
                        </div>

                        {selectedPrDetail.pull.description && (
                          <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--line)', color: '#d4d4d8', fontSize: 12.5 }}>
                            {selectedPrDetail.pull.description}
                          </div>
                        )}

                        {selectedPrDetail.diff?.stat && (
                          <div className="pr-diffstat">{selectedPrDetail.diff.stat}</div>
                        )}

                        {renderMonospaceCodeBlock(
                          selectedPrDetail.diff?.patch ||
                            selectedPrDetail.merge_commit?.patch ||
                            t.emptyDiff,
                          true
                        )}
                      </div>
                    ) : repoPulls.length === 0 ? (
                      <div style={{ padding: 20, border: '1px solid var(--line)', fontFamily: 'var(--font-mono)', fontSize: 12, color: '#9e9ea9' }}>
                        {t.noPrsYet}
                      </div>
                    ) : (
                      <table className="tree-table">
                        <thead>
                          <tr>
                            <th>#</th>
                            <th>STATUS</th>
                            <th>{t.colSubject}</th>
                            <th>{t.branchLabel}</th>
                            <th>{t.colAuthor}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {repoPulls.map((pr) => (
                            <tr key={pr.id}>
                              <td style={{ width: 64, color: '#facc15' }}>#{pr.number}</td>
                              <td style={{ width: 100 }}>
                                <span className={`tag pr-status-${pr.status}`}>
                                  {t.prStatusLabel(pr.status)}
                                </span>
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="link-btn"
                                  onClick={() => void loadPullRequestDetail(activeRepo.slug, pr.id)}
                                >
                                  {pr.title}
                                </button>
                              </td>
                              <td style={{ color: '#9e9ea9' }}>
                                {pr.source_branch} -&gt; {pr.target_branch}
                              </td>
                              <td style={{ width: 140, color: '#9e9ea9' }}>
                                @{pr.author_username || 'member'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </>
                )}
              </>
            )}
          </main>
        </div>
      )}

      {/* Tab 03: Access, SSH Keys & Encrypted Key Vault */}
      {activeTab === 'access' && (
        <main className="forge-main" style={{ maxWidth: 920 }}>
          <h2 style={{ fontFamily: 'var(--font-mono)', fontSize: 16, marginBottom: 16 }}>
            {t.securityVaultHeading}
          </h2>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
            <div style={{ border: '1px solid var(--line)', background: 'var(--bg-1)', padding: 16 }}>
              <div className="rail-head" style={{ padding: '0 0 10px' }}>
                <span>{t.sshKeysHead(nodeStatus?.git_ssh_port || 2222)}</span>
              </div>
              <form onSubmit={handleAddSSHKey} style={{ marginBottom: 14 }}>
                <div className="field">
                  <label>{t.keyLabel}</label>
                  <input
                    className="input mono"
                    placeholder={t.keyLabelPlaceholder}
                    value={newSshTitle}
                    onChange={(e) => setNewSshTitle(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>{t.publicKeyLabel}</label>
                  <textarea
                    className="input mono"
                    style={{ minHeight: 74 }}
                    placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI... user@host"
                    value={newSshPub}
                    onChange={(e) => setNewSshPub(e.target.value)}
                    required
                  />
                </div>
                <button type="submit" className="btn btn-solid">
                  {t.registerSshBtn}
                </button>
              </form>

              {sshKeys.map((k) => (
                <div
                  key={k.id}
                  style={{
                    padding: '8px 10px',
                    border: '1px solid var(--line)',
                    background: 'var(--bg-0)',
                    marginBottom: 6,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <div>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 700 }}>
                      {k.title}
                    </div>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: '#62626d' }}>
                      {k.fingerprint}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => void handleDeleteSSHKey(k.id)}
                  >
                    {t.revokeBtn}
                  </button>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ border: '1px solid var(--line)', background: 'var(--bg-1)', padding: 16 }}>
                <div className="rail-head" style={{ padding: '0 0 10px' }}>
                  <span>{t.inviteTokensHead}</span>
                </div>
                <p style={{ color: '#9e9ea9', fontSize: 12.5, marginBottom: 10 }}>
                  {t.inviteTokensDesc}
                </p>
                <button type="button" className="btn btn-tactical" onClick={handleGenerateInvite}>
                  {t.generateInviteBtn}
                </button>
                {latestInvite && (
                  <div className="mono-box" style={{ marginTop: 10, color: '#4ade80' }}>
                    {latestInvite}
                  </div>
                )}
              </div>

              <div style={{ border: '1px solid var(--line)', background: 'var(--bg-1)', padding: 16 }}>
                <div className="rail-head" style={{ padding: '0 0 10px' }}>
                  <span>{t.vaultBackupHead}</span>
                </div>
                <p style={{ color: '#9e9ea9', fontSize: 12.5, marginBottom: 10 }}>
                  {t.vaultBackupDesc}
                </p>
                <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
                  <input
                    type="password"
                    className="input mono"
                    placeholder={t.vaultPassPlaceholder}
                    value={backupPass}
                    onChange={(e) => setBackupPass(e.target.value)}
                  />
                  <button type="button" className="btn btn-solid" onClick={() => void handleDownloadBackup()}>
                    {t.exportBtn}
                  </button>
                </div>

                <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, marginBottom: 6 }}>
                    {t.vaultImportHead}
                  </div>
                  <p style={{ color: '#9e9ea9', fontSize: 12, marginBottom: 8 }}>
                    {t.vaultImportDesc}
                  </p>
                  <input
                    ref={vaultFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={handleVaultFileSelected}
                  />
                  <div style={{ marginBottom: 8 }}>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => vaultFileInputRef.current?.click()}
                    >
                      {vaultImportName ? t.vaultFileSelected(vaultImportName) : t.chooseVaultFileBtn}
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      type="password"
                      className="input mono"
                      placeholder={t.vaultPassPlaceholder}
                      value={vaultImportPass}
                      onChange={(e) => setVaultImportPass(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-tactical"
                      disabled={vaultImportBusy || !vaultImportJson}
                      onClick={() => void handleImportBackup()}
                    >
                      {t.importVaultBtn}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </main>
      )}

      {/* Bottom tmux-style Tactical Status Bar */}
      <footer className="statusbar">
        <div className="statusbar-group">
          <span style={{ color: '#4ade80' }}>[SYS // {sysNotice}]</span>
          <span>{t.cipherLabel}: {CIPHER_SUITE_ID}</span>
        </div>
        <div className="statusbar-group">
          <span>{t.deviceFpLabel}: {identity?.fingerprint.slice(0, 16)}</span>
          <span>{t.sovereignNodeFooter}</span>
        </div>
      </footer>
      {renderCommandPalette()}
      {renderDesktopModal()}
      {lightboxUrl && (
        <div className="lightbox-backdrop" onClick={() => setLightboxUrl('')}>
          <img src={lightboxUrl} alt={t.decryptedPreviewAlt} className="lightbox-img" />
        </div>
      )}
    </div>
  );
}
