import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { NextFunction, Request, Response, Router } from 'express';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SESSION_COOKIE_NAME = 'mealmetrics_session';
const REMEMBER_ME_DAYS = 30;
const DEFAULT_SESSION_HOURS = 12;
const RESET_TOKEN_MINUTES = 15;

export interface AuthUserRow {
  id: number;
  full_name: string;
  email: string;
  role: 'manager' | 'viewer' | 'admin';
  created_at: string;
}

export interface AuthedRequest extends Request {
  currentUser?: AuthUserRow;
}

function normalizeEmail(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  return Boolean(email) && email.length <= 254 && EMAIL_RE.test(email);
}

function validatePassword(pw: unknown): string | null {
  if (typeof pw !== 'string' || !pw.trim()) return 'Password is required.';
  if (pw.length < 8) return 'Password must be at least 8 characters long.';
  if (pw.length > 128) return 'Password cannot exceed 128 characters.';
  return null;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(storedHash: string, password: string): boolean {
  if (!storedHash || !password) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const protoHeader = String(req.headers['x-forwarded-proto'] || '');
  return protoHeader.split(',')[0].trim().toLowerCase() === 'https';
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.cookie;
  if (!raw) return {};
  const result: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    result[key] = decodeURIComponent(val);
  }
  return result;
}

function setSessionCookie(req: Request, res: Response, rawToken: string, rememberMe: boolean): void {
  const https = isHttpsRequest(req);
  const parts = [`${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`, 'Path=/', 'HttpOnly'];
  if (rememberMe) {
    parts.push(`Max-Age=${REMEMBER_ME_DAYS * 86400}`);
  }
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT', 'HttpOnly'];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function extractRawToken(req: Request): { token: string | null; source: 'bearer' | 'cookie' | null } {
  const auth = String(req.headers.authorization || '');
  if (auth.toLowerCase().startsWith('bearer ')) {
    const t = auth.slice(7).trim();
    if (t) return { token: t, source: 'bearer' };
  }
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], source: 'cookie' };
  }
  return { token: null, source: null };
}

function verifyCookieCsrf(req: Request): boolean {
  if (req.headers['x-requested-with'] !== 'MealMetrics') return false;
  const origin = req.headers.origin;
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const fwdHost = String(req.headers['x-forwarded-host'] || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      const expectedHost = fwdHost || String(req.headers.host || '').toLowerCase();
      if (originHost && expectedHost && originHost !== expectedHost) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export function getAuthenticatedUser(
  db: DatabaseSync,
  req: Request
): { user: AuthUserRow | null; csrfFailed: boolean } {
  const { token, source } = extractRawToken(req);
  if (!token || !source) return { user: null, csrfFailed: false };

  if (source === 'cookie' && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    if (!verifyCookieCsrf(req)) return { user: null, csrfFailed: true };
  }

  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `
      SELECT s.token_hash, s.expires_at, u.id, u.full_name, u.email, u.role, u.created_at
      FROM auth_sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
      `
    )
    .get(tokenHash) as (AuthUserRow & { token_hash: string; expires_at: string }) | undefined;

  if (!row) return { user: null, csrfFailed: false };
  const expMs = Date.parse(row.expires_at);
  if (Number.isNaN(expMs) || expMs <= Date.now()) {
    db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash);
    return { user: null, csrfFailed: false };
  }

  return {
    user: {
      id: Number(row.id),
      full_name: String(row.full_name),
      email: String(row.email),
      role: row.role,
      created_at: String(row.created_at),
    },
    csrfFailed: false,
  };
}

export function createAuthGuards(db: DatabaseSync) {
  const requireAuth = (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const { user, csrfFailed } = getAuthenticatedUser(db, req);
    if (csrfFailed) {
      res.status(403).json({ error: 'Invalid request origin or CSRF header.' });
      return;
    }
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    req.currentUser = user;
    next();
  };

  const requireManager = (req: AuthedRequest, res: Response, next: NextFunction): void => {
    requireAuth(req, res, () => {
      if (!req.currentUser || !['manager', 'admin'].includes(req.currentUser.role)) {
        res.status(403).json({ error: 'Manager privileges required for this operation.' });
        return;
      }
      next();
    });
  };

  return { requireAuth, requireManager };
}

export function mountAuthRoutes(router: Router, db: DatabaseSync): void {
  router.use('/auth', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.post('/auth/register', (req, res) => {
    const payload = req.body ?? {};
    const fullName = String(payload.full_name ?? '').trim();
    const email = normalizeEmail(payload.email);
    const password = payload.password;
    const confirmPassword = payload.confirm_password;

    if (fullName.length < 2 || fullName.length > 100) {
      res.status(400).json({ error: 'Full name must be between 2 and 100 characters.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    const pwErr = validatePassword(password);
    if (pwErr) {
      res.status(400).json({ error: pwErr });
      return;
    }
    if (confirmPassword !== undefined && password !== confirmPassword) {
      res.status(400).json({ error: 'Passwords do not match.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email address already exists.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const pwHash = hashPassword(String(password));
    const info = db
      .prepare(
        `
        INSERT INTO users (full_name, email, password_hash, role, created_at, updated_at)
        VALUES (?, ?, ?, 'manager', ?, ?)
        `
      )
      .run(fullName, email, pwHash, nowIso, nowIso);

    const user = db
      .prepare('SELECT id, full_name, email, role, created_at FROM users WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as unknown as AuthUserRow;

    res.status(201).json({
      ok: true,
      user,
      message: 'Account created successfully. You can now sign in.',
    });
  });

  router.post('/auth/login', (req, res) => {
    const payload = req.body ?? {};
    const email = normalizeEmail(payload.email);
    const password = payload.password;
    const rememberMe = Boolean(payload.remember_me);

    if (!isValidEmail(email) || typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as
      | (AuthUserRow & { password_hash: string })
      | undefined;
    if (!userRow || !verifyPassword(String(userRow.password_hash), password)) {
      res.status(401).json({ error: 'Invalid email address or password.' });
      return;
    }

    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const now = new Date();
    const ttlMs = rememberMe
      ? REMEMBER_ME_DAYS * 86400 * 1000
      : DEFAULT_SESSION_HOURS * 3600 * 1000;
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

    db.prepare(
      `
      INSERT INTO auth_sessions (token_hash, user_id, remember_me, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?)
      `
    ).run(tokenHash, Number(userRow.id), rememberMe ? 1 : 0, now.toISOString(), expiresAt);

    setSessionCookie(req, res, rawToken, rememberMe);
    res.json({
      ok: true,
      user: {
        id: Number(userRow.id),
        full_name: String(userRow.full_name),
        email: String(userRow.email),
        role: userRow.role,
        created_at: String(userRow.created_at),
      },
      token: rawToken,
      expires_at: expiresAt,
      remember_me: rememberMe,
    });
  });

  router.post('/auth/logout', (req, res) => {
    const { token, source } = extractRawToken(req);
    if (source === 'cookie' && req.headers['x-requested-with'] !== 'MealMetrics') {
      res.status(403).json({ error: 'Invalid request header.' });
      return;
    }
    if (token) {
      db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(hashToken(token));
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.get('/auth/me', (req, res) => {
    const { user } = getAuthenticatedUser(db, req);
    if (!user) {
      res.status(401).json({ authenticated: false, user: null });
      return;
    }
    res.json({ authenticated: true, user });
  });

  router.post('/auth/forgot-password', (req, res) => {
    const payload = req.body ?? {};
    const email = normalizeEmail(payload.email);
    const fullName = String(payload.full_name ?? '').trim();
    if (!isValidEmail(email) || !fullName) {
      res.status(400).json({ error: 'Registered email address and full name are required.' });
      return;
    }

    const row = db
      .prepare('SELECT id, full_name FROM users WHERE email = ?')
      .get(email) as { id: number; full_name: string } | undefined;
    if (!row || row.full_name.trim().toLowerCase() !== fullName.toLowerCase()) {
      res.status(404).json({ error: 'No account matched that email address and full name.' });
      return;
    }

    const resetToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashToken(resetToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + RESET_TOKEN_MINUTES * 60000).toISOString();

    db.prepare('UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0').run(Number(row.id));
    db.prepare(
      `
      INSERT INTO password_resets (user_id, token_hash, expires_at, used, created_at)
      VALUES (?, ?, ?, 0, ?)
      `
    ).run(Number(row.id), tokenHash, expiresAt, now.toISOString());

    res.json({
      ok: true,
      reset_token: resetToken,
      expires_in_minutes: RESET_TOKEN_MINUTES,
      message: 'Account verified. Enter your new password below.',
    });
  });

  router.post('/auth/reset-password', (req, res) => {
    const payload = req.body ?? {};
    const email = normalizeEmail(payload.email);
    const resetToken = String(payload.reset_token ?? '').trim();
    const newPassword = payload.new_password;
    const confirmPassword = payload.confirm_password;

    if (!isValidEmail(email) || !resetToken) {
      res.status(400).json({ error: 'Email and reset verification token are required.' });
      return;
    }
    const pwErr = validatePassword(newPassword);
    if (pwErr) {
      res.status(400).json({ error: pwErr });
      return;
    }
    if (confirmPassword !== undefined && newPassword !== confirmPassword) {
      res.status(400).json({ error: 'Passwords do not match.' });
      return;
    }

    const userRow = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as
      | { id: number }
      | undefined;
    if (!userRow) {
      res.status(400).json({ error: 'Invalid or expired reset request.' });
      return;
    }

    const tokenHash = hashToken(resetToken);
    const resetRow = db
      .prepare(
        `
        SELECT id, expires_at FROM password_resets
        WHERE user_id = ? AND token_hash = ? AND used = 0
        ORDER BY id DESC LIMIT 1
        `
      )
      .get(Number(userRow.id), tokenHash) as { id: number; expires_at: string } | undefined;

    if (!resetRow) {
      res.status(400).json({ error: 'Invalid or expired reset token.' });
      return;
    }
    if (Date.parse(resetRow.expires_at) <= Date.now()) {
      db.prepare('UPDATE password_resets SET used = 1 WHERE id = ?').run(Number(resetRow.id));
      res.status(400).json({ error: 'Reset token has expired. Please request a new recovery code.' });
      return;
    }

    const newHash = hashPassword(String(newPassword));
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      newHash,
      new Date().toISOString(),
      Number(userRow.id)
    );
    db.prepare('UPDATE password_resets SET used = 1 WHERE id = ?').run(Number(resetRow.id));
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(Number(userRow.id));

    res.json({
      ok: true,
      message: 'Your password has been updated. Please sign in with your new password.',
    });
  });
}
