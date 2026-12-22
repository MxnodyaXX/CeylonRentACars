import { describe, expect, it } from 'vitest';
import { b64urlDecode, b64urlEncode, encryptPayload, sendPush, vapidAuth } from '../../supabase/functions/_shared/webpush';

// RFC 8291, Appendix A: the example message, keys and salt, and the body it must produce
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

describe('web push encryption (RFC 8291)', () => {
  it('gives exactly the example body from the RFC', async () => {
    const out = await encryptPayload(RFC.plaintext, { p256dh: RFC.uaPublic, auth: RFC.auth },
      { asPublic: b64urlDecode(RFC.asPublic), asPrivate: b64urlDecode(RFC.asPrivate), salt: b64urlDecode(RFC.salt) });
    expect(b64urlEncode(out)).toBe(RFC.body);
  });
  it('a real device can read it back (fresh keys each time)', async () => {
    const s = crypto.subtle;
    const ua = await s.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
    const uaPub = new Uint8Array(await s.exportKey('raw', ua.publicKey));
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const body = await encryptPayload('{"title":"Hi"}', { p256dh: b64urlEncode(uaPub), auth: b64urlEncode(auth) });
    // the receiving side, as a browser does it
    const salt = body.slice(0, 16), idlen = body[20], asPub = body.slice(21, 21 + idlen), cipher = body.slice(21 + idlen);
    const asKey = await s.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const ecdh = new Uint8Array(await s.deriveBits({ name: 'ECDH', public: asKey }, ua.privateKey, 256));
    const h = async (k: Uint8Array, d: Uint8Array) => new Uint8Array(await s.sign('HMAC', await s.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), d));
    const te = new TextEncoder();
    const ikm = await h(await h(auth, ecdh), new Uint8Array([...te.encode('WebPush: info\0'), ...uaPub, ...asPub, 1]));
    const prk = await h(salt, ikm);
    const cek = (await h(prk, te.encode('Content-Encoding: aes128gcm\0\x01'))).slice(0, 16);
    const nonce = (await h(prk, te.encode('Content-Encoding: nonce\0\x01'))).slice(0, 12);
    const plain = new Uint8Array(await s.decrypt({ name: 'AES-GCM', iv: nonce }, await s.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), cipher));
    expect(plain.at(-1)).toBe(2);
    expect(new TextDecoder().decode(plain.slice(0, -1))).toBe('{"title":"Hi"}');
  });
});

describe('VAPID', () => {
  it('signs a token the push service can check with our public key', async () => {
    const s = crypto.subtle;
    const pair = await s.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    const pub = b64urlEncode(await s.exportKey('raw', pair.publicKey));
    const d = (await s.exportKey('jwk', pair.privateKey)).d!;
    const header = await vapidAuth('https://fcm.googleapis.com/fcm/send/abc', { publicKey: pub, privateKey: d, subject: 'mailto:it@example.com' }, 1_000_000);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)!;
    expect(m[4]).toBe(pub);
    expect(JSON.parse(new TextDecoder().decode(b64urlDecode(m[2])))).toEqual({ aud: 'https://fcm.googleapis.com', exp: 1_000_000 + 43200, sub: 'mailto:it@example.com' });
    const ok = await s.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, b64urlDecode(m[3]), new TextEncoder().encode(`${m[1]}.${m[2]}`));
    expect(ok).toBe(true);
  });
  it('a device that unsubscribed is reported as gone', async () => {
    const s = crypto.subtle;
    const pair = await s.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']) as CryptoKeyPair;
    const ua = await s.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
    const v = { publicKey: b64urlEncode(await s.exportKey('raw', pair.publicKey)), privateKey: (await s.exportKey('jwk', pair.privateKey)).d!, subject: 'mailto:x@y.z' };
    const sub = { endpoint: 'https://push.example/1', p256dh: b64urlEncode(await s.exportKey('raw', ua.publicKey)), auth: b64urlEncode(crypto.getRandomValues(new Uint8Array(16))) };
    let sent: RequestInit | undefined;
    const r = await sendPush(sub, { title: 'x' }, v, (async (_u: string, init: RequestInit) => { sent = init; return new Response(null, { status: 410 }); }) as unknown as typeof fetch);
    expect(r).toEqual({ ok: false, gone: true, status: 410 });
    expect((sent!.headers as Record<string, string>)['Content-Encoding']).toBe('aes128gcm');
  });
});
