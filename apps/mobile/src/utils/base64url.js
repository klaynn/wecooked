import { Buffer } from 'buffer';

// The `buffer` package React Native uses has no 'base64url' encoding (it throws "Unknown encoding"
// on device while Node accepts it), so convert through plain base64.
export function toBase64Url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(value) {
  const base64 = String(value).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(base64 + '='.repeat((4 - (base64.length % 4)) % 4), 'base64');
}
