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

export interface DecryptedPayload {
  v: 1;
  text: string;
  code?: CodeAttachment;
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

// Loads existing device keypair from localStorage or generates a fresh cryptographic identity.
export async function getOrCreateDeviceIdentity(): Promise<StoredDeviceIdentity> {
  const raw = localStorage.getItem(STORAGE_KEY_BUNDLE);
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

  localStorage.setItem(STORAGE_KEY_BUNDLE, JSON.stringify(identity));
  return identity;
}

// Channel Epoch Key Cache (channelId:epoch -> Base64 32-byte AES-256 key)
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

// Wraps the 256-bit channel epoch key specifically for a target member device via ECDH + HKDF + AES-256-GCM.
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

// Unwraps a channel epoch key addressed to our device.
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

// Encrypts a chat message (text + optional code block) with AES-256-GCM and signs the envelope with ECDSA P-256.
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

// Decrypts an AEAD envelope and optionally verifies the sender device's cryptographic signature.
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

// Exports an encrypted Recovery Kit JSON protected by a passphrase (PBKDF2-SHA256 + AES-256-GCM).
export async function exportEncryptedKeyBackup(passphrase: string): Promise<string> {
  const identity = await getOrCreateDeviceIdentity();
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
