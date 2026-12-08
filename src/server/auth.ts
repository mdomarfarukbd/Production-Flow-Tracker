import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import type { Request, Response, NextFunction } from 'express';
import { UserRole } from '../types';

export interface StoredUserRecord {
  id: string;
  username: string;
  role: UserRole;
  fullName: string;
  passwordHash: string;
  mustChangePassword?: boolean;
  lastActive?: string;
}

export interface SanitizedUser {
  id: string;
  username: string;
  role: UserRole;
  fullName: string;
  mustChangePassword?: boolean;
  hasPassword: boolean;
  lastActive?: string;
}

export interface SessionTokenPayload {
  sub: string;
  username: string;
  role: UserRole;
  fullName: string;
  jti: string;
  iat: number;
  exp: number;
  maxExp: number;
}

export interface AuthenticatedRequest extends Request {
  authUser?: {
    id: string;
    username: string;
    role: UserRole;
    fullName: string;
    mustChangePassword: boolean;
    jti: string;
    maxExp: number;
  };
}

const SLIDING_TTL_SECONDS = 12 * 3600; // 12 hours
const MAX_SESSION_LIFETIME_SECONDS = 30 * 86400; // 30 days
const REFRESH_THRESHOLD_SECONDS = 6 * 3600; // Refresh if < 6h left
const BCRYPT_ROUNDS = 10;

// Secret read from process.env with CSPRNG in-memory fallback (never hardcoded)
const SESSION_SIGNING_KEY: string =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const revokedTokens = new Map<string, number>();

function cleanupRevokedTokens() {
  const now = Math.floor(Date.now() / 1000);
  for (const [jti, exp] of revokedTokens.entries()) {
    if (exp <= now) revokedTokens.delete(jti);
  }
}

export function revokeSessionToken(jti: string, exp: number): void {
  revokedTokens.set(jti, exp);
  if (revokedTokens.size > 500) cleanupRevokedTokens();
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(b64, 'base64').toString('utf-8');
}

export function signSessionToken(
  user: { id: string; username: string; role: UserRole; fullName: string },
  existingMaxExp?: number
): string {
  const now = Math.floor(Date.now() / 1000);
  const maxExp = existingMaxExp ?? now + MAX_SESSION_LIFETIME_SECONDS;
  const exp = Math.min(maxExp, now + SLIDING_TTL_SECONDS);

  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload: SessionTokenPayload = {
    sub: user.id,
    username: user.username,
    role: user.role,
    fullName: user.fullName,
    jti: crypto.randomUUID(),
    iat: now,
    exp,
    maxExp,
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${header}.${encodedPayload}`;
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', SESSION_SIGNING_KEY).update(signingInput).digest()
  );
  return `${signingInput}.${sig}`;
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, encodedPayload, sig] = parts;
    const signingInput = `${header}.${encodedPayload}`;
    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', SESSION_SIGNING_KEY).update(signingInput).digest()
    );

    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const payload = JSON.parse(base64UrlDecode(encodedPayload)) as SessionTokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp <= now || !payload.maxExp || payload.maxExp <= now) {
      return null;
    }
    if (payload.jti && revokedTokens.has(payload.jti)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, BCRYPT_ROUNDS);
}

export function verifyPassword(plain: string, hash: string): boolean {
  if (!plain || !hash) return false;
  try {
    return bcrypt.compareSync(plain, hash);
  } catch {
    return false;
  }
}

export function sanitizeUser(user: StoredUserRecord): SanitizedUser {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    fullName: user.fullName,
    mustChangePassword: Boolean(user.mustChangePassword),
    hasPassword: Boolean(user.passwordHash),
    lastActive: user.lastActive,
  };
}

function isBcryptHash(val?: string): boolean {
  return Boolean(val && /^\$2[aby]\$\d{2}\$/.test(val));
}

function writeUsersAtomic(usersFile: string, users: StoredUserRecord[]): void {
  const temp = `${usersFile}.tmp.${Date.now()}`;
  fs.writeFileSync(temp, JSON.stringify(users, null, 2), 'utf-8');
  fs.renameSync(temp, usersFile);
}

/**
 * Seeds default users if users.json does not exist, or migrates any plaintext/unhashed
 * users to bcrypt hashes cleanly on startup.
 */
export function initAndMigrateUsers(usersFile: string): StoredUserRecord[] {
  const dir = path.dirname(usersFile);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  if (!fs.existsSync(usersFile)) {
    const seeded: StoredUserRecord[] = [
      {
        id: 'u1',
        username: 'admin',
        role: 'admin',
        fullName: 'System Admin',
        passwordHash: hashPassword('admin123'),
        mustChangePassword: false,
        lastActive: 'Never',
      },
      {
        id: 'u2',
        username: 'kiron',
        role: 'editor',
        fullName: 'Kiron (Delivery Desk)',
        passwordHash: hashPassword('editor123'),
        mustChangePassword: false,
        lastActive: 'Never',
      },
      {
        id: 'u3',
        username: 'monjil',
        role: 'editor',
        fullName: 'Monjil (Floor Supervisor)',
        passwordHash: hashPassword('editor123'),
        mustChangePassword: false,
        lastActive: 'Never',
      },
      {
        id: 'u4',
        username: 'editor',
        role: 'editor',
        fullName: 'General Editor',
        passwordHash: hashPassword('editor123'),
        mustChangePassword: false,
        lastActive: 'Never',
      },
    ];
    writeUsersAtomic(usersFile, seeded);
    return seeded;
  }

  let parsed: any[] = [];
  try {
    const raw = fs.readFileSync(usersFile, 'utf-8');
    const json = JSON.parse(raw);
    if (Array.isArray(json)) parsed = json;
  } catch {
    parsed = [];
  }

  let changed = false;
  const migrated: StoredUserRecord[] = parsed.map((u: any) => {
    const cleanRole: UserRole = u.role === 'admin' ? 'admin' : 'editor';
    if (isBcryptHash(u.passwordHash) && !u.password) {
      return {
        id: String(u.id || `u-${Date.now()}`),
        username: String(u.username || '').trim().toLowerCase(),
        role: cleanRole,
        fullName: String(u.fullName || u.username || 'User'),
        passwordHash: u.passwordHash,
        mustChangePassword: Boolean(u.mustChangePassword),
        lastActive: u.lastActive,
      };
    }

    changed = true;
    const legacyPlain = typeof u.password === 'string' && u.password.trim() ? u.password.trim() : null;
    const defaultSecret = cleanRole === 'admin' ? 'admin123' : 'editor123';
    const secretToHash = legacyPlain || defaultSecret;

    return {
      id: String(u.id || `u-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`),
      username: String(u.username || '').trim().toLowerCase(),
      role: cleanRole,
      fullName: String(u.fullName || u.username || 'User'),
      passwordHash: isBcryptHash(u.passwordHash) ? u.passwordHash : hashPassword(secretToHash),
      mustChangePassword:
        u.mustChangePassword !== undefined ? Boolean(u.mustChangePassword) : false,
      lastActive: u.lastActive,
    };
  });

  if (changed) {
    writeUsersAtomic(usersFile, migrated);
    console.log(`[Auth] Migrated ${migrated.length} user(s) to bcrypt password hashes.`);
  }

  return migrated;
}

export function loadStoredUsers(usersFile: string): StoredUserRecord[] {
  return initAndMigrateUsers(usersFile);
}

export function saveStoredUsersToDisk(usersFile: string, users: StoredUserRecord[]): void {
  writeUsersAtomic(usersFile, users);
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') return proto.split(',')[0].trim() === 'https';
  return false;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const https = isHttpsRequest(req);
  const parts = [
    `tpl_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${MAX_SESSION_LIFETIME_SECONDS}`,
  ];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  const parts = [
    'tpl_session=',
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function verifyCookieMutationOrigin(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.headers['x-requested-with']) return true;
  const origin = req.headers.origin;
  const expectedHost = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  if (origin && expectedHost) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === expectedHost) return true;
    } catch {
      return false;
    }
  }
  return !origin;
}

export function createAuthMiddleware(usersFile: string) {
  const attachSessionUser = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    let token: string | null = null;
    let fromCookieOnly = false;

    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else {
      const cookies = parseCookieHeader(req.headers.cookie);
      if (cookies.tpl_session) {
        token = cookies.tpl_session;
        fromCookieOnly = true;
      }
    }

    if (!token) {
      return next();
    }

    if (fromCookieOnly && !verifyCookieMutationOrigin(req)) {
      return res.status(403).json({ success: false, error: 'Cross-site request validation failed.' });
    }

    const payload = verifySessionToken(token);
    if (!payload) {
      return next();
    }

    // Always resolve authoritative user & role from server users.json
    const users = loadStoredUsers(usersFile);
    const liveUser = users.find(
      u => u.id === payload.sub || u.username.toLowerCase() === payload.username.toLowerCase()
    );
    if (!liveUser) {
      return next();
    }

    req.authUser = {
      id: liveUser.id,
      username: liveUser.username,
      role: liveUser.role,
      fullName: liveUser.fullName,
      mustChangePassword: Boolean(liveUser.mustChangePassword),
      jti: payload.jti,
      maxExp: payload.maxExp,
    };

    // Sliding window renewal
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp - now < REFRESH_THRESHOLD_SECONDS && now < payload.maxExp) {
      const refreshed = signSessionToken(liveUser, payload.maxExp);
      setSessionCookie(req, res, refreshed);
      res.setHeader('X-Session-Token', refreshed);
    }

    return next();
  };

  const requireAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ success: false, error: 'Authentication required. Please log in.' });
    }
    return next();
  };

  const requirePasswordReady = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ success: false, error: 'Authentication required.' });
    }
    if (req.authUser.mustChangePassword) {
      return res.status(403).json({
        success: false,
        code: 'MUST_CHANGE_PASSWORD',
        error: 'Default admin password must be changed before performing workspace actions.',
      });
    }
    return next();
  };

  const requireEditorOrAdmin = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ success: false, error: 'Authentication required. Please log in.' });
    }
    if (req.authUser.role !== 'admin' && req.authUser.role !== 'editor') {
      return res.status(403).json({ success: false, error: 'Forbidden: insufficient permissions.' });
    }
    if (req.authUser.mustChangePassword) {
      return res.status(403).json({
        success: false,
        code: 'MUST_CHANGE_PASSWORD',
        error: 'Please change your default password before performing actions.',
      });
    }
    return next();
  };

  const requireAdmin = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ success: false, error: 'Authentication required. Please log in.' });
    }
    if (req.authUser.role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Forbidden: Admin access required.' });
    }
    if (req.authUser.mustChangePassword) {
      return res.status(403).json({
        success: false,
        code: 'MUST_CHANGE_PASSWORD',
        error: 'Default admin password must be changed before accessing admin tools.',
      });
    }
    return next();
  };

  return {
    attachSessionUser,
    requireAuth,
    requirePasswordReady,
    requireEditorOrAdmin,
    requireAdmin,
  };
}
