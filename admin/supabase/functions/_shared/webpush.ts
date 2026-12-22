// Web Push (the notifications Chrome, Edge, Firefox, Android and iPhone home-screen apps show) — sent straight to the
// browser's push service, with only WebCrypto: the message is encrypted for that one device (RFC 8291, aes128gcm)
// and signed with our VAPID key (RFC 8292). Runs in the Edge Function (Deno) and in the Node unit tests.
//
// Keys: VAPID_PUBLIC_KEY (65-byte uncompressed P-256 point) and VAPID_PRIVATE_KEY (32 bytes), base64url —
// the format `npx web-push generate-vapid-keys` prints.

export interface PushSubscriptionKeys { endpoint: string; p256dh: string; auth: string }
export interface Vapid { publicKey: string; privateKey: string; subject: string }

const enc = new TextEncoder();
/** bytes as WebCrypto / fetch want them (newer TypeScript is strict about the buffer type) */
const B = (u: Uint8Array) => u as unknown as ArrayBuffer;
// deno-lint-ignore no-explicit-any
const subtle = (): SubtleCrypto => (globalThis as any).crypto.subtle;

export function b64urlDecode(s: string): Uint8Array {
  const b = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function b64urlEncode(a: ArrayBuffer | Uint8Array): string {
  const u = a instanceof Uint8Array ? a : new Uint8Array(a);
  let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await subtle().importKey('raw', B(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await subtle().sign('HMAC', k, B(data)));
}
/** a P-256 key from its raw public point (and private scalar) */
function jwk(pub: Uint8Array, d?: Uint8Array): JsonWebKey {
  return { kty: 'EC', crv: 'P-256', x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33, 65)), ...(d ? { d: b64urlEncode(d) } : {}), ext: true };
}

/**
 * The encrypted body for one device (RFC 8291). `fixed` is only for the tests (the RFC's example keys and salt).
 */
export async function encryptPayload(text: string, sub: { p256dh: string; auth: string },
  fixed?: { asPublic: Uint8Array; asPrivate: Uint8Array; salt: Uint8Array }): Promise<Uint8Array> {
  const uaPublic = b64urlDecode(sub.p256dh);
  const authSecret = b64urlDecode(sub.auth);
  let asPublic: Uint8Array, asKey: CryptoKey;
  if (fixed) {
    asPublic = fixed.asPublic;
    asKey = await subtle().importKey('jwk', jwk(fixed.asPublic, fixed.asPrivate), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  } else {
    const pair = await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
    asPublic = new Uint8Array(await subtle().exportKey('raw', pair.publicKey));
    asKey = pair.privateKey;
  }
  const uaKey = await subtle().importKey('raw', B(uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: uaKey }, asKey, 256));
  const salt = fixed?.salt ?? (globalThis.crypto.getRandomValues(new Uint8Array(16)));

  const prkKey = await hmac(authSecret, ecdh);
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, enc.encode('Content-Encoding: aes128gcm\0\x01'))).slice(0, 16);
  const nonce = (await hmac(prk, enc.encode('Content-Encoding: nonce\0\x01'))).slice(0, 12);

  const key = await subtle().importKey('raw', B(cek), 'AES-GCM', false, ['encrypt']);
  const plain = concat(enc.encode(text), new Uint8Array([2]));   // one record: the text + the last-record delimiter
  const cipher = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: B(nonce) }, key, B(plain)));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, cipher);
}

/** The VAPID "Authorization" header for a push service (valid 12 hours) */
export async function vapidAuth(endpoint: string, v: Vapid, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const pub = b64urlDecode(v.publicKey);
  const key = await subtle().importKey('jwk', jwk(pub, b64urlDecode(v.privateKey)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o: unknown) => b64urlEncode(enc.encode(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: v.subject })}`;
  const sig = await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, key, B(enc.encode(unsigned)));
  return `vapid t=${unsigned}.${b64urlEncode(sig)}, k=${v.publicKey}`;
}

export interface PushResult { ok: boolean; gone: boolean; status: number }

/** Send one message to one device. `gone` = the device unsubscribed (delete it). */
export async function sendPush(sub: PushSubscriptionKeys, message: unknown, v: Vapid, f: typeof fetch = fetch): Promise<PushResult> {
  const body = await encryptPayload(JSON.stringify(message), sub);
  const res = await f(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuth(sub.endpoint, v),
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
      TTL: '86400', Urgency: 'high',
    },
    body: B(body),
  });
  return { ok: res.status >= 200 && res.status < 300, gone: res.status === 404 || res.status === 410, status: res.status };
}
