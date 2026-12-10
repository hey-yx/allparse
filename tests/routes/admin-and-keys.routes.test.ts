import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createApp } from '@/bootstrap/app';
import { historyStore } from '@/infra/history';
import { apiKeyStore } from '@/services/api-keys';
import { parseCache } from '@/services/cache';
import { resetChannelPolicyForTests } from '@/infra/channel-policy';
import fixture from '../fixtures/douyin/aweme-video.json';

const app = createApp();
const realFetch = globalThis.fetch;
const prevRequireKey = process.env.REQUIRE_API_KEY;

function stubDouyinFetch() {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes('/aweme/v1/web/aweme/detail/')) {
      return new Response(JSON.stringify(fixture), { status: 200 });
    }
    return new Response('unexpected', { status: 500 });
  }) as typeof fetch;
}

beforeEach(() => {
  apiKeyStore.resetForTests(null);
  historyStore.resetForTests(null);
  parseCache.resetForTests();
  resetChannelPolicyForTests();
  stubDouyinFetch();
  process.env.REQUIRE_API_KEY = 'true';
});

afterEach(() => {
  if (prevRequireKey === undefined) delete process.env.REQUIRE_API_KEY;
  else process.env.REQUIRE_API_KEY = prevRequireKey;
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

describe('API 密钥鉴权与管理端真实接口', () => {
  test('未带密钥调用 /parse 返回 401 API_KEY_REQUIRED', async () => {
    const res = await app.handle(
      new Request('http://localhost/parse', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '10.9.0.1' },
        body: JSON.stringify({ url: 'https://www.douyin.com/video/7300000000000099001' }),
      }),
    );
    expect(res.status).toBe(401);
    const body = (await res.json()) as { success: boolean; error?: { code: string } };
    expect(body.success).toBe(false);
    expect(body.error?.code).toBe('API_KEY_REQUIRED');
  });

  test('创建密钥 → 调用 /parse 计次 → 吊销后拦截 → 查询真实任务与指标', async () => {
    // 1. 创建密钥
    const createRes = await app.handle(
      new Request('http://localhost/admin/keys', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '测试生产密钥', scopes: ['parse:read'] }),
      }),
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as {
      success: boolean;
      data: { key: { id: string; prefix: string; calls: number; status: string }; secret: string };
    };
    expect(created.success).toBe(true);
    expect(created.data.secret.startsWith('ak_live_')).toBe(true);

    // 2. 带密钥调用 /parse（成功）
    const parseRes = await app.handle(
      new Request('http://localhost/parse', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${created.data.secret}`,
          'x-real-ip': '10.9.0.2',
        },
        body: JSON.stringify({ url: 'https://www.douyin.com/video/7300000000000099002' }),
      }),
    );
    expect(parseRes.status).toBe(200);

    // 3. 密钥调用计数 +1
    const listRes = await app.handle(new Request('http://localhost/admin/keys'));
    const listBody = (await listRes.json()) as {
      data: Array<{ id: string; calls: number; lastUsedAt: number | null; status: string }>;
    };
    expect(listBody.data[0]?.calls).toBe(1);
    expect(listBody.data[0]?.lastUsedAt).not.toBeNull();

    // 4. 真实任务列表与真实指标
    const tasksRes = await app.handle(new Request('http://localhost/admin/tasks'));
    const tasksBody = (await tasksRes.json()) as { data: Array<{ platform: string; state: string }> };
    expect(tasksBody.data.length).toBe(1);
    expect(tasksBody.data[0]?.platform).toBe('douyin');
    expect(tasksBody.data[0]?.state).toBe('ok');

    const metricsRes = await app.handle(new Request('http://localhost/admin/metrics?range=24h'));
    const metricsBody = (await metricsRes.json()) as {
      data: {
        totals: { total: number; live: number; cached: number };
        platforms: Array<{ id: string; requests: number }>;
      };
    };
    expect(metricsBody.data.totals.total).toBe(1);
    expect(metricsBody.data.totals.live).toBe(1);
    expect(metricsBody.data.platforms.find((p) => p.id === 'douyin')?.requests).toBe(1);

    // 5. 吊销密钥后再次调用应 401 API_KEY_INVALID
    const revokeRes = await app.handle(
      new Request(`http://localhost/admin/keys/${created.data.key.id}/revoke`, { method: 'POST' }),
    );
    expect(revokeRes.status).toBe(200);

    const blockedRes = await app.handle(
      new Request('http://localhost/parse', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': created.data.secret,
          'x-real-ip': '10.9.0.3',
        },
        body: JSON.stringify({ url: 'https://www.douyin.com/video/7300000000000099003' }),
      }),
    );
    expect(blockedRes.status).toBe(401);
    const blockedBody = (await blockedRes.json()) as { error?: { code: string } };
    expect(blockedBody.error?.code).toBe('API_KEY_INVALID');
  });

  test('缺少 parse:read 权限的密钥返回 403 API_KEY_FORBIDDEN', async () => {
    const createRes = await app.handle(
      new Request('http://localhost/admin/keys', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '仅中转密钥', scopes: ['media:proxy'] }),
      }),
    );
    const created = (await createRes.json()) as { data: { secret: string } };

    const res = await app.handle(
      new Request('http://localhost/parse', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${created.data.secret}`,
          'x-real-ip': '10.9.0.4',
        },
        body: JSON.stringify({ url: 'https://www.douyin.com/video/7300000000000099004' }),
      }),
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error?: { code: string } };
    expect(body.error?.code).toBe('API_KEY_FORBIDDEN');
  });
});
