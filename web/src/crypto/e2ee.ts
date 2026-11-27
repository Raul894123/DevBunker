// DevBunker Client-Side End-to-End Encryption Engine (WebCrypto Suite v1)
// Primitives: ECDH P-256 + HKDF-SHA256 + AES-256-GCM + ECDSA P-256-SHA256

export const CIPHER_SUITE_ID = 'MLS_128_ECDH_P256_AES256GCM_SHA256_ECDSA';
const STORAGE_KEY_BUNDLE = 'devbunker.device_keystore.v1';
const STORAGE_CHANNEL_KEYS = 'devbunker.channel_keys.v1';

export interface StoredDeviceIdentity {
  deviceId: string;
  identityPublicSpkiB64: string;
  identityPrivatePkcs8B64: string;
  exchangePublicSpkiB64: string;
  exchangePrivatePkcs8B64: string;
  fingerprint: string;
  createdAt: number;
}

export interface CodeAttachment {
  filename: string;
  language: string;
  content: string;
}

export interface GitSyncAttachment {
  repoSlug: string;
  branch: string;
  sha: string;
  shortSha: string;
  subject: string;
  filePath?: string;
}

export interface MediaAttachment {
  blobId: string;
  kind: 'voice' | 'image' | 'video' | 'file';
  filename: string;
  mimeType: string;
  sizeBytes: number;
  chunkCount: number;
  fileKeyB64: string;
  baseIvB64: string;
  cipherSha256: string;
  durationSec?: number;
  waveform?: number[];
  width?: number;
  height?: number;
}

export interface ReplyReference {
  msgId: string;
  seqId: number;
  senderUsername: string;
  excerpt: string;
}

export interface PullRequestAttachment {
  repoSlug: string;
  prId: string;
  prNumber: number;
  title: string;
  sourceBranch: string;
  targetBranch: string;
  status: 'open' | 'merged' | 'closed';
  mergeShortSha?: string;
}

export interface DecryptedPayload {
  v: 1;
  text: string;
  code?: CodeAttachment;
  gitSync?: GitSyncAttachment;
  prEvent?: PullRequestAttachment;
  replyTo?: ReplyReference;
  media?: MediaAttachment;
  sentAt: number;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomId(prefix: string): string {
  const buf = new Uint8Array(9);
  crypto.getRandomValues(buf);
  return `${prefix}_${bytesToHex(buf)}`;
}

export async function getOrCreateDeviceIdentity(accountScope = 'default'): Promise<StoredDeviceIdentity> {
  const scopeKey = `${STORAGE_KEY_BUNDLE}:${accountScope.trim().toLowerCase() || 'default'}`;
  const raw = localStorage.getItem(scopeKey) || (accountScope === 'default' ? localStorage.getItem(STORAGE_KEY_BUNDLE) : null);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as StoredDeviceIdentity;
      if (parsed.deviceId && parsed.identityPublicSpkiB64 && parsed.exchangePublicSpkiB64) {
        return parsed;
      }
    } catch {
      // Regenerate below if corrupted
    }
  }

  const signPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const dhPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );

  const idPub = new Uint8Array(await crypto.subtle.exportKey('spki', signPair.publicKey));
  const idPriv = new Uint8Array(await crypto.subtle.exportKey('pkcs8', signPair.privateKey));
  const exPub = new Uint8Array(await crypto.subtle.exportKey('spki', dhPair.publicKey));
  const exPriv = new Uint8Array(await crypto.subtle.exportKey('pkcs8', dhPair.privateKey));

  const digestInput = new Uint8Array(idPub.length + exPub.length);
  digestInput.set(idPub, 0);
  digestInput.set(exPub, idPub.length);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', toArrayBuffer(digestInput)));
  const fingerprint = bytesToHex(hash).slice(0, 24);

  const identity: StoredDeviceIdentity = {
    deviceId: randomId('dev'),
    identityPublicSpkiB64: bytesToBase64(idPub),
    identityPrivatePkcs8B64: bytesToBase64(idPriv),
    exchangePublicSpkiB64: bytesToBase64(exPub),
    exchangePrivatePkcs8B64: bytesToBase64(exPriv),
    fingerprint,
    createdAt: Date.now(),
  };

  localStorage.setItem(scopeKey, JSON.stringify(identity));
  return identity;
}

function loadChannelKeyMap(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_CHANNEL_KEYS) || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

export function getCachedChannelKey(channelId: string, epoch: number): Uint8Array | null {
  const map = loadChannelKeyMap();
  const val = map[`${channelId}:${epoch}`];
  return val ? base64ToBytes(val) : null;
}

export function cacheChannelKey(channelId: string, epoch: number, rawKey32: Uint8Array): void {
  const map = loadChannelKeyMap();
  map[`${channelId}:${epoch}`] = bytesToBase64(rawKey32);
  localStorage.setItem(STORAGE_CHANNEL_KEYS, JSON.stringify(map));
}

export function getAllCachedChannelKeys(channelId: string): Map<number, Uint8Array> {
  const map = loadChannelKeyMap();
  const out = new Map<number, Uint8Array>();
  const prefix = `${channelId}:`;
  for (const [k, val] of Object.entries(map)) {
    if (!k.startsWith(prefix) || !val) continue;
    const epoch = Number(k.slice(prefix.length));
    if (Number.isFinite(epoch) && epoch > 0) {
      try {
        out.set(epoch, base64ToBytes(val));
      } catch {
        // Ignore malformed entry
      }
    }
  }
  return out;
}

export function generateFreshEpochKey(): Uint8Array {
  const key = new Uint8Array(32);
  crypto.getRandomValues(key);
  return key;
}

async function deriveWrappingKey(
  myExchangePrivatePkcs8B64: string,
  peerExchangePublicSpkiB64: string,
  channelId: string,
  epoch: number
): Promise<CryptoKey> {
  const privKey = await crypto.subtle.importKey(
    'pkcs8',
    toArrayBuffer(base64ToBytes(myExchangePrivatePkcs8B64)),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const pubKey = await crypto.subtle.importKey(
    'spki',
    toArrayBuffer(base64ToBytes(peerExchangePublicSpkiB64)),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: pubKey },
    privKey,
    256
  );

  const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  const info = new TextEncoder().encode(`devbunker-epoch-wrap:${channelId}:${epoch}`);
  const salt = new Uint8Array(32);

  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toArrayBuffer(salt),
      info: toArrayBuffer(info),
    },
    hkdfBase,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function wrapEpochKeyForDevice(
  rawEpochKey: Uint8Array,
  senderIdentity: StoredDeviceIdentity,
  recipientExchangePubB64: string,
  channelId: string,
  epoch: number
): Promise<string> {
  const wrapKey = await deriveWrappingKey(
    senderIdentity.exchangePrivatePkcs8B64,
    recipientExchangePubB64,
    channelId,
    epoch
  );
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      wrapKey,
      toArrayBuffer(rawEpochKey)
    )
  );
  const combined = new Uint8Array(iv.length + ct.length);
  combined.set(iv, 0);
  combined.set(ct, iv.length);
  return bytesToBase64(combined);
}

export async function unwrapEpochKeyFromDevice(
  wrappedB64: string,
  myIdentity: StoredDeviceIdentity,
  senderExchangePubB64: string,
  channelId: string,
  epoch: number
): Promise<Uint8Array> {
  const combined = base64ToBytes(wrappedB64);
  const iv = combined.slice(0, 12);
  const ct = combined.slice(12);

  const wrapKey = await deriveWrappingKey(
    myIdentity.exchangePrivatePkcs8B64,
    senderExchangePubB64,
    channelId,
    epoch
  );
  const raw = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    wrapKey,
    toArrayBuffer(ct)
  );
  return new Uint8Array(raw);
}

export async function encryptAndSignMessage(
  payload: DecryptedPayload,
  rawEpochKey: Uint8Array,
  channelId: string,
  epoch: number,
  identity: StoredDeviceIdentity
): Promise<{ ciphertextEnvelope: string; signatureB64: string }> {
  const aesKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(rawEpochKey),
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const aad = new TextEncoder().encode(`${channelId}:${epoch}:${identity.deviceId}`);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));

  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) },
      aesKey,
      toArrayBuffer(plaintext)
    )
  );

  const envelopeBytes = new Uint8Array(iv.length + ciphertext.length);
  envelopeBytes.set(iv, 0);
  envelopeBytes.set(ciphertext, iv.length);
  const ciphertextEnvelope = bytesToBase64(envelopeBytes);

  const signKey = await crypto.subtle.importKey(
    'pkcs8',
    toArrayBuffer(base64ToBytes(identity.identityPrivatePkcs8B64)),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const sigInput = new TextEncoder().encode(`${channelId}:${epoch}:${ciphertextEnvelope}`);
  const sigBytes = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signKey,
      toArrayBuffer(sigInput)
    )
  );

  return {
    ciphertextEnvelope,
    signatureB64: bytesToBase64(sigBytes),
  };
}

export async function decryptAndVerifyMessage(
  ciphertextEnvelope: string,
  signatureB64: string,
  rawEpochKey: Uint8Array,
  channelId: string,
  epoch: number,
  senderDeviceId: string,
  senderIdentityPubB64?: string
): Promise<{ payload: DecryptedPayload; signatureVerified: boolean }> {
  const envelopeBytes = base64ToBytes(ciphertextEnvelope);
  const iv = envelopeBytes.slice(0, 12);
  const ct = envelopeBytes.slice(12);
  const aad = new TextEncoder().encode(`${channelId}:${epoch}:${senderDeviceId}`);

  const aesKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(rawEpochKey),
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );

  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) },
    aesKey,
    toArrayBuffer(ct)
  );
  const payload = JSON.parse(new TextDecoder().decode(plainBuf)) as DecryptedPayload;

  let signatureVerified = false;
  if (senderIdentityPubB64 && signatureB64) {
    try {
      const verifyKey = await crypto.subtle.importKey(
        'spki',
        toArrayBuffer(base64ToBytes(senderIdentityPubB64)),
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
      );
      const sigInput = new TextEncoder().encode(`${channelId}:${epoch}:${ciphertextEnvelope}`);
      signatureVerified = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        verifyKey,
        toArrayBuffer(base64ToBytes(signatureB64)),
        toArrayBuffer(sigInput)
      );
    } catch {
      signatureVerified = false;
    }
  }

  return { payload, signatureVerified };
}

export async function exportEncryptedKeyBackup(passphrase: string, accountScope = 'default'): Promise<string> {
  const identity = await getOrCreateDeviceIdentity(accountScope);
  const channelKeys = loadChannelKeyMap();
  const secretBundle = JSON.stringify({ identity, channelKeys });

  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const baseKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(new TextEncoder().encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aesKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: toArrayBuffer(salt), iterations: 210000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(new TextEncoder().encode(secretBundle))
    )
  );

  return JSON.stringify(
    {
      bunkerBackupVersion: 1,
      kdf: 'PBKDF2-SHA256-210k',
      saltB64: bytesToBase64(salt),
      ivB64: bytesToBase64(iv),
      ciphertextB64: bytesToBase64(ct),
    },
    null,
    2
  );
}

export async function importEncryptedKeyBackup(
  backupJson: string,
  passphrase: string,
  accountScope = 'default'
): Promise<{ identity: StoredDeviceIdentity; importedChannelKeys: number }> {
  const parsed = JSON.parse(backupJson) as {
    bunkerBackupVersion?: number;
    saltB64?: string;
    ivB64?: string;
    ciphertextB64?: string;
  };
  if (
    parsed.bunkerBackupVersion !== 1 ||
    !parsed.saltB64 ||
    !parsed.ivB64 ||
    !parsed.ciphertextB64
  ) {
    throw new Error('Invalid DevBunker vault backup format');
  }

  const salt = base64ToBytes(parsed.saltB64);
  const iv = base64ToBytes(parsed.ivB64);
  const ct = base64ToBytes(parsed.ciphertextB64);

  const baseKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(new TextEncoder().encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aesKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: toArrayBuffer(salt), iterations: 210000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    aesKey,
    toArrayBuffer(ct)
  );
  const bundle = JSON.parse(new TextDecoder().decode(plainBuf)) as {
    identity?: StoredDeviceIdentity;
    channelKeys?: Record<string, string>;
  };

  if (
    !bundle.identity?.deviceId ||
    !bundle.identity?.identityPrivatePkcs8B64 ||
    !bundle.identity?.exchangePrivatePkcs8B64
  ) {
    throw new Error('Vault backup missing valid device private keys');
  }

  const normalizedScope = accountScope.trim().toLowerCase() || 'default';
  const scopeKey = `${STORAGE_KEY_BUNDLE}:${normalizedScope}`;
  localStorage.setItem(scopeKey, JSON.stringify(bundle.identity));
  if (normalizedScope === 'default') {
    localStorage.setItem(STORAGE_KEY_BUNDLE, JSON.stringify(bundle.identity));
  }

  const mergedKeys = {
    ...loadChannelKeyMap(),
    ...(bundle.channelKeys || {}),
  };
  localStorage.setItem(STORAGE_CHANNEL_KEYS, JSON.stringify(mergedKeys));

  return {
    identity: bundle.identity,
    importedChannelKeys: Object.keys(bundle.channelKeys || {}).length,
  };
}

// --- Phase 3: Client-Side Chunked Media AEAD Encryption ---

export function generateRandomBytes(len: number): Uint8Array {
  const out = new Uint8Array(len);
  crypto.getRandomValues(out);
  return out;
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', toArrayBuffer(data)));
  return bytesToHex(digest);
}

function deriveChunkIV(baseIv12: Uint8Array, chunkIndex: number): Uint8Array {
  const iv = new Uint8Array(baseIv12);
  const view = new DataView(iv.buffer, iv.byteOffset, iv.byteLength);
  const prev = view.getUint32(8, false);
  view.setUint32(8, (prev ^ (chunkIndex >>> 0)) >>> 0, false);
  return iv;
}

export async function encryptMediaChunk(
  plainChunk: Uint8Array,
  rawFileKey32: Uint8Array,
  baseIv12: Uint8Array,
  blobId: string,
  chunkIndex: number,
  isFinal: boolean
): Promise<Uint8Array> {
  const aesKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(rawFileKey32),
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const iv = deriveChunkIV(baseIv12, chunkIndex);
  const aad = new TextEncoder().encode(`${blobId}:${chunkIndex}:${isFinal ? 1 : 0}`);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) },
    aesKey,
    toArrayBuffer(plainChunk)
  );
  return new Uint8Array(ct);
}

export async function decryptMediaChunk(
  cipherChunk: Uint8Array,
  rawFileKey32: Uint8Array,
  baseIv12: Uint8Array,
  blobId: string,
  chunkIndex: number,
  isFinal: boolean
): Promise<Uint8Array> {
  const aesKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(rawFileKey32),
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );
  const iv = deriveChunkIV(baseIv12, chunkIndex);
  const aad = new TextEncoder().encode(`${blobId}:${chunkIndex}:${isFinal ? 1 : 0}`);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad) },
    aesKey,
    toArrayBuffer(cipherChunk)
  );
  return new Uint8Array(pt);
}
