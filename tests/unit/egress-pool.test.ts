import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { proxyPool, resetEgressForTests, resolveProxy, rotateProxy } from '@/infra/proxy';
import { parseUrl } from '@/services/parse.service';
import { parseCache } from '@/services/cache';
import { metrics } from '@/infra/metrics';
import { resetChannelPolicyForTests } from '@/infra/channel-policy';
import { AppError } from '@/core/errors';
import { register } from '@/platforms/registry';
import { instagramAdapter } from '@/platforms/instagram/adapter';
import type { FetchCtx } from '@/types/platform';
import reelFixture from '../fixtures/instagram/graphql-reel.json';

/** 出口池：多代理逗号分隔；平台按 IP 限流时冷却当前出口并自动换下一个 */

const A = 'http://proxy-a:1';
const B = 'http://proxy-b:2';
const C = 'http://proxy-c:3';
const realFetch = globalThis.fetch;
register(instagramAdapter);

beforeEach(() => {
  delete process.env.PROXY_INSTAGRAM;
  delete process.env.HTTPS_PROXY;
  resetEgressForTests();
  parseCache.resetForTests();
  metrics.reset();
  resetChannelPolicyForTests();
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.PROXY_INSTAGRAM;
  delete process.env.HTTPS_PROXY;
});

describe('proxy 出口池', () => {
  test('单代理 / 未配置：与旧行为一致', () => {
    expect(resolveProxy('instagram')).toBeUndefined();
    process.env.HTTPS_PROXY = A;
    expect(resolveProxy('instagram')).toBe(A);
    expect(rotateProxy('instagram', A)).toBeUndefined();
  });

  test('逗号/空白分隔、去重保序；PROXY_<PLATFORM> 优先于 HTTPS_PROXY', () => {
    process.env.HTTPS_PROXY = C;
    process.env.PROXY_INSTAGRAM = `${A}, ${B} ${A}`;
    expect(proxyPool('instagram')).toEqual([A, B]);
    expect(proxyPool('twitter')).toEqual([C]);
  });

  test('rotate：失败出口进冷却，resolve 不再返回它；全冷却时退回池首', () => {
    process.env.PROXY_INSTAGRAM = `${A},${B}`;
    const t = 1_000_000;
    expect(resolveProxy('instagram', t)).toBe(A);
    expect(rotateProxy('instagram', A, t)).toBe(B);
    expect(resolveProxy('instagram', t + 1)).toBe(B);
    expect(rotateProxy('instagram', B, t + 1)).toBeUndefined();
    expect(resolveProxy('instagram', t + 2)).toBe(A);
    // 冷却到期后恢复
    expect(resolveProxy('instagram', t + 11 * 60_000)).toBe(A);
  });
});

describe('parseUrl 换出口重试', () => {
  const makeCtx = (proxyUrl?: string): FetchCtx => ({
    signal: AbortSignal.timeout(15_000),
    channel: 'http',
    logger: { info() {}, warn() {}, error() {} },
    instagramDocId: 'doc',
    proxyUrl,
  });

  function stubIg(blockedProxies: string[]) {
    const used: string[] = [];
    globalThis.fetch = (async (req: RequestInfo | URL, init?: RequestInit & { proxy?: string }) => {
      const url = String(req instanceof Request ? req.url : req);
      if (url === 'https://www.instagram.com/') {
        return new Response('', { status: 200, headers: [['set-cookie', 'csrftoken=t; Path=/']] });
      }
      if (url.includes('/embed/')) {
        return new Response('', { status: 429 });
      }
      used.push(init?.proxy ?? '');
      if (blockedProxies.includes(init?.proxy ?? '')) {
        return new Response(
          '{"message":"Please wait a few minutes before you try again.","require_login":true}',
          {
            status: 401,
          },
        );
      }
      return new Response(JSON.stringify(reelFixture), { status: 200 });
    }) as typeof fetch;
    return used;
  }

  test('出口 A 被 IG 限流 → 自动换 B 成功，并记住 A 冷却', async () => {
    process.env.PROXY_INSTAGRAM = `${A},${B}`;
    const used = stubIg([A]);
    const { result } = await parseUrl(
      'https://www.instagram.com/reel/Cegress1/',
      makeCtx(resolveProxy('instagram')),
    );
    expect(result.platform).toBe('instagram');
    expect(used).toEqual([A, B]);
    expect(resolveProxy('instagram')).toBe(B);
  });

  test('池里全被限流：抛 RATE_LIMITED，每个出口只试一次', async () => {
    process.env.PROXY_INSTAGRAM = `${A},${B}`;
    const used = stubIg([A, B]);
    try {
      await parseUrl('https://www.instagram.com/reel/Cegress2/', makeCtx(resolveProxy('instagram')));
      expect.unreachable();
    } catch (e) {
      expect((e as AppError).code).toBe('RATE_LIMITED');
    }
    expect(used).toEqual([A, B]);
  });

  test('单出口被限流：不换、直接抛（旧行为）', async () => {
    process.env.PROXY_INSTAGRAM = A;
    const used = stubIg([A]);
    try {
      await parseUrl('https://www.instagram.com/reel/Cegress3/', makeCtx(A));
      expect.unreachable();
    } catch (e) {
      expect((e as AppError).code).toBe('RATE_LIMITED');
    }
    expect(used).toEqual([A]);
  });
});
