import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createApp } from '@/bootstrap/app';
import { settingsStore } from '@/infra/settings';
import { proxyPool } from '@/infra/proxy';

const app = createApp();
const realFetch = globalThis.fetch;

describe('管理台系统设置与优先级（面板 > 环境变量 > 默认）', () => {
  beforeEach(() => {
    settingsStore.resetForTests();
    delete process.env.HTTPS_PROXY;
    delete process.env.PROXY_YOUTUBE;
    delete process.env.MEDIA_PROXY_CONCURRENCY;
    process.env.ADMIN_AUTH_REQUIRED = 'false';
  });

  afterEach(() => {
    settingsStore.resetForTests();
    globalThis.fetch = realFetch;
    delete process.env.ADMIN_AUTH_REQUIRED;
    delete process.env.HTTPS_PROXY;
    delete process.env.PROXY_YOUTUBE;
    delete process.env.MEDIA_PROXY_CONCURRENCY;
  });

  test('面板配置覆盖环境变量，留空回退环境变量', async () => {
    process.env.HTTPS_PROXY = 'http://env-global:8080';
    process.env.PROXY_YOUTUBE = 'http://env-yt:8080';

    expect(proxyPool('youtube')).toEqual(['http://env-yt:8080']);
    expect(proxyPool('tiktok')).toEqual(['http://env-global:8080']);

    const putRes = await app.handle(
      new Request('http://localhost/admin/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          proxyYoutube: 'http://panel-yt:9090',
          mediaProxyConcurrency: 5,
        }),
      }),
    );
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as {
      success: boolean;
      data: {
        settings: { proxyYoutube: string; mediaProxyConcurrency: number };
        sources: { proxyYoutube: string; httpsProxy: string; mediaProxyConcurrency: string };
      };
    };
    expect(putBody.success).toBe(true);
    expect(putBody.data.settings.proxyYoutube).toBe('http://panel-yt:9090');
    expect(putBody.data.settings.mediaProxyConcurrency).toBe(5);
    expect(putBody.data.sources.proxyYoutube).toBe('panel');
    expect(putBody.data.sources.httpsProxy).toBe('env');
    expect(proxyPool('youtube')).toEqual(['http://panel-yt:9090']);

    // 清空面板配置后回退环境变量
    await app.handle(
      new Request('http://localhost/admin/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ proxyYoutube: '' }),
      }),
    );
    expect(proxyPool('youtube')).toEqual(['http://env-yt:8080']);
  });

  test('海外平台无代理且上游失败时提示配置出站代理', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('connect timeout');
    }) as unknown as typeof fetch;

    const res = await app.handle(
      new Request('http://localhost/parse', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
      }),
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error?: { message?: string } };
    expect(body.error?.message).toContain('海外出站代理');
    expect(body.error?.message).toContain('PROXY_YOUTUBE');
  });
});
