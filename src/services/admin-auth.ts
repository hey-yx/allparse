import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createChallenge, verifySolution, type Challenge, type Solution } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/sha';
import { AppError } from '@/core/errors';

const CHALLENGE_TTL_SEC = 300;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const usedNonces = new Map<string, number>();
const revokedTokens = new Map<string, number>();
const loginFailures = new Map<string, { count: number; resetAt: number }>();

const runtimeSecret = randomBytes(32).toString('hex');

function sessionSecret(): string {
  return (process.env.ADMIN_SESSION_SECRET ?? '').trim() || runtimeSecret;
}

function configuredUsername(): string {
  return (process.env.ADMIN_USERNAME ?? '').trim() || 'admin';
}

function configuredPassword(): string {
  return (process.env.ADMIN_PASSWORD ?? '').trim() || 'allparse-admin';
}

function configuredUnlockPassword(): string {
  return (process.env.ADMIN_UNLOCK_PASSWORD ?? '').trim();
}

export function isPreviewModeEnabled(): boolean {
  const env = (process.env.PREVIEW_MODE ?? '').trim().toLowerCase();
  return env === 'true' || env === '1' || env === 'on';
}

export function isUnlockConfigured(): boolean {
  return configuredUnlockPassword().length > 0;
}

export type AdminSessionMode = 'preview' | 'full';

export interface AdminSession {
  username: string;
  expiresAt: number;
  mode: AdminSessionMode;
}

function sha256(val: string): Buffer {
  return createHash('sha256').update(val).digest();
}

function safeEqualText(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

function cleanupExpired(): void {
  const now = Date.now();
  const nowSec = Math.floor(now / 1000);
  for (const [nonce, exp] of usedNonces) {
    if (exp <= nowSec) usedNonces.delete(nonce);
  }
  for (const [sig, exp] of revokedTokens) {
    if (exp <= now) revokedTokens.delete(sig);
  }
  for (const [ip, rec] of loginFailures) {
    if (rec.resetAt <= now) loginFailures.delete(ip);
  }
}

export async function createAltchaChallenge(): Promise<Challenge> {
  cleanupExpired();
  return createChallenge({
    algorithm: 'SHA-256',
    cost: 4000,
    deriveKey,
    hmacSignatureSecret: sessionSecret(),
    expiresAt: Math.floor(Date.now() / 1000) + CHALLENGE_TTL_SEC,
  });
}

async function verifyAltcha(rawPayload: string): Promise<void> {
  let decoded: { challenge?: Challenge; solution?: Solution };
  try {
    const jsonText = rawPayload.trim().startsWith('{')
      ? rawPayload
      : Buffer.from(rawPayload.trim(), 'base64').toString('utf8');
    decoded = JSON.parse(jsonText) as { challenge?: Challenge; solution?: Solution };
  } catch {
    throw new AppError('INVALID_URL', '人机验证载荷格式无效，请重新验证');
  }

  if (!decoded.challenge?.parameters?.nonce || !decoded.solution) {
    throw new AppError('INVALID_URL', '请先完成人机交互验证');
  }

  const nonce = decoded.challenge.parameters.nonce;
  if (usedNonces.has(nonce)) {
    throw new AppError('INVALID_URL', '人机验证已使用，请重新点击验证');
  }

  const result = await verifySolution({
    challenge: decoded.challenge,
    solution: decoded.solution,
    hmacSignatureSecret: sessionSecret(),
    deriveKey,
  });

  if (result.expired) {
    throw new AppError('INVALID_URL', '人机验证已过期，请重新验证');
  }
  if (!result.verified) {
    throw new AppError('INVALID_URL', '人机验证未通过，请重试');
  }

  usedNonces.set(
    nonce,
    decoded.challenge.parameters.expiresAt ?? Math.floor(Date.now() / 1000) + CHALLENGE_TTL_SEC,
  );
}

function checkAndRecordLoginRate(ip: string, failed: boolean): void {
  const now = Date.now();
  const cur = loginFailures.get(ip);
  if (cur && cur.resetAt > now && cur.count >= 10) {
    throw new AppError('RATE_LIMITED', '登录尝试过于频繁，请 1 分钟后再试');
  }
  if (failed) {
    if (!cur || cur.resetAt <= now) {
      loginFailures.set(ip, { count: 1, resetAt: now + 60_000 });
    } else {
      cur.count += 1;
    }
  } else {
    loginFailures.delete(ip);
  }
}

function signSession(username: string, mode: AdminSessionMode): {
  token: string;
  username: string;
  expiresAt: number;
  mode: AdminSessionMode;
} {
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const payload = Buffer.from(
    JSON.stringify({ sub: username, mode, iat: now, exp: expiresAt }),
  ).toString('base64url');
  const sig = createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  return {
    token: `${payload}.${sig}`,
    username,
    expiresAt,
    mode,
  };
}

export async function loginAdmin(
  input: { username: string; password: string; altchaPayload: string },
  ip: string,
): Promise<{
  token: string;
  username: string;
  expiresAt: number;
  mode: AdminSessionMode;
  previewMode: boolean;
  canUnlock: boolean;
}> {
  cleanupExpired();
  checkAndRecordLoginRate(ip, false);

  try {
    await verifyAltcha(input.altchaPayload);
  } catch (err) {
    checkAndRecordLoginRate(ip, true);
    throw err;
  }

  const okUser = safeEqualText(input.username.trim(), configuredUsername());
  const okPass = safeEqualText(input.password, configuredPassword());
  if (!okUser || !okPass) {
    checkAndRecordLoginRate(ip, true);
    throw new AppError('API_KEY_INVALID', '账号或密码错误');
  }

  const mode: AdminSessionMode = isPreviewModeEnabled() ? 'preview' : 'full';
  const session = signSession(configuredUsername(), mode);
  return {
    ...session,
    previewMode: mode === 'preview',
    canUnlock: isUnlockConfigured(),
  };
}

export function unlockFullMode(
  current: AdminSession,
  password: string,
  ip: string,
  currentToken: string | null,
): {
  token: string;
  username: string;
  expiresAt: number;
  mode: AdminSessionMode;
  previewMode: boolean;
  canUnlock: boolean;
} {
  cleanupExpired();
  checkAndRecordLoginRate(ip, false);

  const unlockPass = configuredUnlockPassword();
  if (!unlockPass) {
    throw new AppError('API_KEY_FORBIDDEN', '服务端未配置 ADMIN_UNLOCK_PASSWORD，无法解锁完整模式');
  }
  if (!safeEqualText(password, unlockPass)) {
    checkAndRecordLoginRate(ip, true);
    throw new AppError('API_KEY_INVALID', '非预览模式密码错误');
  }

  revokeAdminToken(currentToken);
  const session = signSession(current.username, 'full');
  return {
    ...session,
    previewMode: false,
    canUnlock: true,
  };
}

export function lockPreviewMode(
  current: AdminSession,
  currentToken: string | null,
): {
  token: string;
  username: string;
  expiresAt: number;
  mode: AdminSessionMode;
  previewMode: boolean;
  canUnlock: boolean;
} {
  if (!isPreviewModeEnabled()) {
    throw new AppError('API_KEY_FORBIDDEN', '当前未启用预览模式');
  }
  revokeAdminToken(currentToken);
  const session = signSession(current.username, 'preview');
  return {
    ...session,
    previewMode: true,
    canUnlock: isUnlockConfigured(),
  };
}

export function extractAdminToken(request: Request): string | null {
  const auth = request.headers.get('authorization');
  if (auth) {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match?.[1]) return match[1].trim();
  }
  const headerToken = request.headers.get('x-admin-token');
  if (headerToken?.trim()) return headerToken.trim();
  return null;
}

export function verifyAdminToken(token: string | null): AdminSession {
  cleanupExpired();
  if (!token) {
    throw new AppError('API_KEY_REQUIRED', '请先登录管理台');
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new AppError('API_KEY_INVALID', '会话无效，请重新登录');
  }
  const [payload, sig] = parts as [string, string];
  if (revokedTokens.has(sig)) {
    throw new AppError('API_KEY_INVALID', '会话已退出，请重新登录');
  }
  const expectedSig = createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  if (!safeEqualText(sig, expectedSig)) {
    throw new AppError('API_KEY_INVALID', '会话签名无效，请重新登录');
  }
  let parsed: { sub?: string; exp?: number; mode?: string };
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      exp?: number;
      mode?: string;
    };
  } catch {
    throw new AppError('API_KEY_INVALID', '会话载荷损坏，请重新登录');
  }
  if (!parsed.sub || !parsed.exp || parsed.exp <= Date.now()) {
    throw new AppError('API_KEY_INVALID', '会话已过期，请重新登录');
  }
  const mode: AdminSessionMode =
    parsed.mode === 'preview' || parsed.mode === 'full'
      ? parsed.mode
      : isPreviewModeEnabled()
        ? 'preview'
        : 'full';
  return { username: parsed.sub, expiresAt: parsed.exp, mode };
}

export function revokeAdminToken(token: string | null): void {
  if (!token) return;
  const parts = token.split('.');
  if (parts.length !== 2) return;
  revokedTokens.set(parts[1]!, Date.now() + SESSION_TTL_MS);
}

/**
 * 管理台会话强制校验：
 * - 运行环境默认开启（REQUIRE_ADMIN_AUTH !== 'false'）
 * - 测试环境默认关闭以兼容未带登录态的路由测试，除非显式设置 REQUIRE_ADMIN_AUTH=true
 */
export function isAdminAuthRequired(): boolean {
  const env = (process.env.REQUIRE_ADMIN_AUTH ?? '').trim().toLowerCase();
  if (env === 'true' || env === '1') return true;
  if (env === 'false' || env === '0') return false;
  return process.env.NODE_ENV !== 'test';
}

export function resetAdminAuthForTests(): void {
  usedNonces.clear();
  revokedTokens.clear();
  loginFailures.clear();
}
