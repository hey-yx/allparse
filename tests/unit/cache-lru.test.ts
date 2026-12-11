import { expect, test } from 'bun:test';
import { AppError } from '@/core/errors';
import { ParseCache } from '@/services/cache';

const r = (id: string) => ({ platform: 'douyin', id, kind: 'video', assets: [] }) as never;

test('风控止血窗口过期后恢复', async () => {
  const c = new ParseCache({ riskTtlMs: 20 });
  c.setPlatformRisk('douyin', new AppError('RISK_CONTROL', 'x'));
  expect(c.getPlatformRisk('douyin')).toBeDefined();
  await Bun.sleep(40);
  expect(c.getPlatformRisk('douyin')).toBeUndefined();
});

test('超出容量时淘汰最久未读的条目，读过的保留', () => {
  const c = new ParseCache();
  for (let i = 0; i < 5000; i++) c.set(`k${i}`, r(String(i)));
  c.get('k0');
  c.set('new', r('n'));
  expect(c.get('k0')).toBeDefined();
  expect(c.get('k1')).toBeUndefined();
});

test('已过期直链不入缓存', () => {
  const c = new ParseCache();
  c.set('a', { platform: 'douyin', id: 'a', kind: 'video', assets: [], expiresAt: 1 } as never);
  expect(c.get('a')).toBeUndefined();
});
