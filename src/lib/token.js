import { createHmac, timingSafeEqual } from 'node:crypto';

export function signToken(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function verifyToken(token, secret, nowMs) {
  if (!token || typeof token !== 'string') return null;
  const index = token.lastIndexOf('.');
  if (index <= 0) return null;
  const body = token.slice(0, index);
  const signature = token.slice(index + 1);
  const expected = createHmac('sha256', secret).update(body).digest();
  let given;
  try {
    given = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload || typeof payload.sub !== 'number') return null;
    if (payload.exp && payload.exp <= nowMs) return null;
    return payload;
  } catch {
    return null;
  }
}
