import { createHmac, randomBytes } from 'node:crypto';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
export const STEP_SEC = 30;

export function base32(bytes: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const b of bytes) { value = (value << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; out += ALPHABET[(value >>> bits) & 31]; } value &= (1 << bits) - 1; }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}
function fromBase32(s: string): Buffer {
  let bits = 0, value = 0; const out: number[] = [];
  for (const c of s) { value = (value << 5) | ALPHABET.indexOf(c); bits += 5; if (bits >= 8) { bits -= 8; out.push((value >>> bits) & 255); } value &= (1 << bits) - 1; }
  return Buffer.from(out);
}
export const newSecret = () => base32(randomBytes(20));
/** 50 random bits each: far beyond guessing with ten tries. */
export const newRecoveryCodes = () => Array.from({ length: 10 }, () => base32(randomBytes(7)).slice(0, 10));

/** RFC 6238 with the settings every authenticator app understands: SHA-1, 30 seconds, 6 digits. */
export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest(), at = mac[19]! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** The step a code belongs to, or null. A clock may be half a minute off either way. */
export function stepOf(secret: string, code: string, now = Date.now()): number | null {
  const step = Math.floor(now / 1000 / STEP_SEC);
  return [step, step - 1, step + 1].find((s) => codeAt(secret, s) === code) ?? null;
}
export const otpauth = (secret: string, email: string) => `otpauth://totp/OmniAI:${encodeURIComponent(email)}?secret=${secret.toUpperCase()}&issuer=OmniAI`;
