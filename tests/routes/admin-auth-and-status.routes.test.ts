import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { solveChallenge, type Challenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/sha';
import { createApp } from '@/bootstrap/app';
import { resetAdminAuthForTests } from '@/services/admin-auth';
import { resetStatusMonitorForTests } from '@/infra/status-monitor';

const app = createApp();
const prevRequireAdmin = process.env.REQUIRE_ADMIN_AUTH;
const prevRequireKey = process.env.REQUIRE_API_KEY;

beforeEach(() => {
  resetAdminAuthForTests();
  resetStatusMonitorForTests();
  process.env.REQUIRE_ADMIN_AUTH = 'true';
  process.env.REQUIRE_API_KEY = 'true';
});

afterEach(() => {
  if (prevRequireAdmin === undefined) delete process.env.REQUIRE_ADMIN_AUTH;
  else process.env.REQUIRE_ADMIN_AUTH = prevRequireAdmin;
  if (prevRequireKey === undefined) delete process.env.REQUIRE_API_KEY;
  else process.env.REQUIRE_API_KEY = prevRequireKey;
});

async function solveAltchaFromApi(): Promise<string> {
  const res = await app.handle(new Request('http://localhost/admin/altcha'));
  expect(res.status).toBe(200);
  const challenge = (await res.json()) as Challenge;
  const solution = await solveChallenge({ challenge, deriveKey });
  expect(solution).not.toBeNull();
  return Buffer.from(JSON.stringify({ challenge, solution })).toString('base64');
}

describe('管理台 ALTCHA 交互认证、安全头与 Gatus 状态拨测', () => {
  test('未登录访问管理端接口一律返回 401，且响应带安全头', async () => {
    for (const path of ['/admin/me', '/admin/keys', '/admin/tasks', '/admin/metrics', '/admin/status']) {
      const res = await app.handle(new Request(`http://localhost${path}`));
      expect(res.status).toBe(401);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('x-frame-options')).toBe('DENY');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    }
  });

  test('ALTCHA 交互认证 + 账号密码登录 → 防重放 → 跑通全套 Gatus 状态拨测 → 退出登录失效', async () => {
    // 1. 伪造 ALTCHA 载荷被拒
    const badRes = await app.handle(
      new Request('http://localhost/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '10.8.0.1' },
        body: JSON.stringify({
          username: 'admin',
          password: 'allparse-admin',
          altchaPayload: 'invalid-payload',
        }),
      }),
    );
    expect(badRes.status).toBe(400);

    // 2. 获取并求解真实 ALTCHA 挑战后登录成功
    const payload = await solveAltchaFromApi();
    const loginRes = await app.handle(
      new Request('http://localhost/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '10.8.0.2' },
        body: JSON.stringify({
          username: 'admin',
          password: 'allparse-admin',
          altchaPayload: payload,
        }),
      }),
    );
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as { data: { token: string; username: string } };
    expect(loginBody.data.username).toBe('admin');

    // 3. 同一 ALTCHA 载荷重放被拒
    const replayRes = await app.handle(
      new Request('http://localhost/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '10.8.0.2' },
        body: JSON.stringify({
          username: 'admin',
          password: 'allparse-admin',
          altchaPayload: payload,
        }),
      }),
    );
    expect(replayRes.status).toBe(400);

    const authHeaders = { authorization: `Bearer ${loginBody.data.token}` };

    // 4. 验证 /admin/me
    const meRes = await app.handle(new Request('http://localhost/admin/me', { headers: authHeaders }));
    expect(meRes.status).toBe(200);

    // 5. 运行并验证所有 Gatus 迁移端点拨测全部健康
    const statusRes = await app.handle(
      new Request('http://localhost/admin/status', { headers: authHeaders }),
    );
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      data: Array<{ id: string; healthy: boolean; history: unknown[] }>;
    };
    expect(statusBody.data.length).toBe(7);
    for (const ep of statusBody.data) {
      expect(ep.healthy).toBe(true);
      expect(ep.history.length).toBe(1);
    }

    // 6. 退出登录后原 token 失效
    const logoutRes = await app.handle(
      new Request('http://localhost/admin/logout', { method: 'POST', headers: authHeaders }),
    );
    expect(logoutRes.status).toBe(200);

    const afterLogout = await app.handle(new Request('http://localhost/admin/me', { headers: authHeaders }));
    expect(afterLogout.status).toBe(401);
  });

  test('关闭 REQUIRE_API_KEY 时，parse-auth 状态探针仍健康通过', async () => {
    process.env.REQUIRE_API_KEY = 'false';
    const payload = await solveAltchaFromApi();
    const loginRes = await app.handle(
      new Request('http://localhost/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '10.8.0.3' },
        body: JSON.stringify({
          username: 'admin',
          password: 'allparse-admin',
          altchaPayload: payload,
        }),
      }),
    );
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as { data: { token: string } };
    const statusRes = await app.handle(
      new Request('http://localhost/admin/status/probe', {
        method: 'POST',
        headers: { authorization: `Bearer ${loginBody.data.token}` },
      }),
    );
    expect(statusRes.status).toBe(200);
    const body = (await statusRes.json()) as {
      data: Array<{ id: string; healthy: boolean }>;
    };
    const parseAuth = body.data.find((ep) => ep.id === 'parse-auth');
    expect(parseAuth?.healthy).toBe(true);
  });
});
