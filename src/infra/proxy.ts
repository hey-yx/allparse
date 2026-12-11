import type { Platform } from '@/types/platform';
import { settingsStore } from '@/infra/settings';

/**
 * 出站代理解析：PROXY_<PLATFORM> 覆盖 → HTTPS_PROXY 兜底。
 * 只给海外平台用（youtube 等）；国内四平台保持直连，不走这里。
 * YouTube 直链绑 IP：解析（adapter fetch）与 /media 中转（fetchUpstream）必须拿到同一个值。
 * 代理串只认 http://（Bun proxy 选项不支持 socks5）；部署机别设 NO_PROXY（实测会拦掉显式 proxy）。
 *
 * 出口池：值可写成逗号分隔的多个代理（PROXY_INSTAGRAM=http://a:1,http://b:2）。
 * 解析被平台按 IP 限流/风控（RATE_LIMITED / RISK_CONTROL）时，该出口进入冷却，
 * 自动换池里下一个健康出口重试；冷却期内 resolveProxy 也不再返回它。
 * 单个代理（或不配）时行为与之前完全一致。
 */

/** 出口被限流/风控后的冷却时间：IG 这类按 IP 软封通常几分钟到几十分钟 */
const COOLDOWN_MS = 10 * 60_000;

/** 代理串 → 冷却截止时间（ms）。进程级状态：冷却是对「出口 IP 的名声」的记忆，不绑平台 */
const cooling = new Map<string, number>();

/** 某平台配置的出口池（去重保序）；未配置返回空数组 = 直连 */
export function proxyPool(platform: Platform): string[] {
  const raw = settingsStore.getPlatformProxyRaw(platform);
  return [...new Set(raw.split(/[,\s]+/).filter(Boolean))];
}

const healthy = (p: string, now: number) => (cooling.get(p) ?? 0) <= now;

/** 当前应使用的出口：池里第一个不在冷却期的；全在冷却就退回池首（总比直连被封强） */
export function resolveProxy(platform: Platform, now = Date.now()): string | undefined {
  const pool = proxyPool(platform);
  return pool.find((p) => healthy(p, now)) ?? pool[0];
}

/** 标记 failed 出口被限流并进入冷却，返回池里另一个健康出口；没有可换的返回 undefined */
export function rotateProxy(platform: Platform, failed: string, now = Date.now()): string | undefined {
  cooling.set(failed, now + COOLDOWN_MS);
  return proxyPool(platform).find((p) => p !== failed && healthy(p, now));
}

/** 测试用：清空冷却记忆 */
export function resetEgressForTests(): void {
  cooling.clear();
}
