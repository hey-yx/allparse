#!/usr/bin/env bun
/**
 * 真机渠道验证：对 9 个平台的真实样本逐个 /parse，并对返回的每条直链（主资源 + 各档位）做：
 *   1. 可达性：不带 Referer 的 Range GET，必须 200/206 且是媒体类型；
 *   2. 画质核对：ffprobe 读真实宽高，与解析结果声明的 width/height 比对；
 *   3. 档位一致：variants 的标签（如 1080p）与真实短边是否吻合。
 *
 * 用法：
 *   bun scripts/live-check.ts                # 打 http://127.0.0.1:7777
 *   BASE=http://127.0.0.1:7790 bun scripts/live-check.ts
 *   ONLY=bilibili,youtube bun scripts/live-check.ts
 *   PROBE=0 bun scripts/live-check.ts        # 只测解析与可达性，不跑 ffprobe
 * 样本取自 gatus/samples.local.yaml，退出码 = 失败项数。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE ?? 'http://127.0.0.1:7777';
const ONLY = (process.env.ONLY ?? '').split(',').filter(Boolean);
const PROBE = process.env.PROBE !== '0';
const API_KEY = process.env.API_KEY;

interface Variant {
  ratio: string;
  url: string;
  width?: number;
  height?: number;
}
interface Asset {
  type: string;
  url: string;
  width?: number;
  height?: number;
  audioUrl?: string;
  variants?: Variant[];
  backups?: string[];
}
interface Parsed {
  platform: string;
  kind: string;
  title: string;
  via: string;
  assets: Asset[];
}

const samples: { name: string; url: string }[] = [];
const yaml = readFileSync(join(import.meta.dir, '../gatus/samples.local.yaml'), 'utf8');
for (const block of yaml.split(/^- name:/m).slice(1)) {
  const name = block.split('\n')[0]!.trim();
  const m = block.match(/body: '\{"url": "([^"]+)"\}'/);
  if (m) samples.push({ name, url: m[1]!.replace(/\\u0026/g, '&') });
}

/** 小红书视频笔记必须带 xsec_token，没有固定样本：从浏览器打开探索流自取一条视频笔记（取不到就跳过）。XHS_AUTO=0 关闭 */
async function pickXhsVideoNote(): Promise<string | null> {
  if (process.env.XHS_AUTO === '0' || (ONLY.length && !ONLY.some((o) => '小红书xhs'.includes(o))))
    return null;
  try {
    const { browserGateway, closeBrowser } = await import('../src/infra/browser');
    const html = await browserGateway.getDocumentHtml('https://www.xiaohongshu.com/explore', 25000);
    await closeBrowser();
    // 探索流里 type=video 的卡片：<a href="/explore/<id>?xsec_token=..."> 附近带 play-icon；取不到类型就取前几条逐个交给 /parse 判 kind
    const re = /\/explore\/([0-9a-f]{24})\?xsec_token=([^&"']+)/g;
    const notes = [...html.matchAll(re)]
      .slice(0, 12)
      .map((m) => `https://www.xiaohongshu.com/explore/${m[1]}?xsec_token=${m[2]}&xsec_source=pc_feed`);
    for (const u of notes) {
      const r = await fetch(`${BASE}/parse`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(API_KEY ? { authorization: `Bearer ${API_KEY}` } : {}),
        },
        body: JSON.stringify({ url: u }),
      }).then((x) => x.json() as Promise<{ success: boolean; data?: Parsed }>);
      if (r.success && r.data?.kind === 'video') return u;
    }
  } catch {
    /* 无浏览器/无网络：跳过 */
  }
  return null;
}
const xhsVideo = await pickXhsVideoNote();
if (xhsVideo) samples.push({ name: '小红书·视频(自取)', url: xhsVideo });

const run = async (cmd: string[], ms: number) => {
  const p = Bun.spawn({ cmd, stdout: 'pipe', stderr: 'pipe' });
  const t = setTimeout(() => p.kill(9), ms);
  const [out] = await Promise.all([new Response(p.stdout).text(), p.exited]);
  clearTimeout(t);
  return out;
};

async function reach(url: string): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(url, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(20000) });
      const ct = r.headers.get('content-type') ?? '';
      await r.body?.cancel();
      if (r.status !== 200 && r.status !== 206) return `HTTP ${r.status}`;
      if (!/video|audio|image|octet-stream|mpegurl/i.test(ct)) return `content-type ${ct}`;
      return null;
    } catch (e) {
      if (attempt === 0) {
        await Bun.sleep(500);
        continue;
      }
      return `网络错误 ${(e as Error).message}`;
    }
  }
  return null;
}

async function probeSize(url: string): Promise<{ w: number; h: number } | null> {
  const out = await run(
    [
      'ffprobe',
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height',
      '-of',
      'csv=p=0:s=x',
      url,
    ],
    40000,
  );
  const m = out.trim().match(/^(\d+)x(\d+)/);
  return m ? { w: Number(m[1]), h: Number(m[2]) } : null;
}

const short = (w: number, h: number) => Math.min(w, h);
/** 档位标签 → 期望短边（"1080p"/"1080P"/"4k"）；识别不了返回 null（如 origin / hd / 标准） */
function labelHeight(r: string): number | null {
  const m = r.match(/^(\d{3,4})p/i);
  if (m) return Number(m[1]);
  if (/^4k$/i.test(r)) return 2160;
  return null;
}

interface Row {
  name: string;
  ok: boolean;
  /** 出口 IP 被平台限流/风控（RATE_LIMITED/RISK_CONTROL）：环境问题，不是代码缺陷，单列不计失败 */
  blocked?: boolean;
  issues: string[];
  notes: string[];
}
const rows: Row[] = [];

for (const s of samples) {
  const platform = s.name.split('·')[0]!;
  if (ONLY.length && !ONLY.some((o) => s.name.toLowerCase().includes(o) || s.url.includes(o))) continue;
  const row: Row = { name: s.name, ok: true, issues: [], notes: [] };
  rows.push(row);
  const fail = (m: string) => {
    row.ok = false;
    row.issues.push(m);
  };
  let data: Parsed | undefined;
  try {
    const res = await fetch(`${BASE}/parse`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(API_KEY ? { authorization: `Bearer ${API_KEY}` } : {}),
      },
      body: JSON.stringify({ url: s.url }),
      signal: AbortSignal.timeout(120000),
    });
    const body = (await res.json()) as {
      success: boolean;
      data?: Parsed;
      error?: { code: string; message: string };
    };
    if (!body.success) {
      if (body.error?.code === 'RATE_LIMITED' || body.error?.code === 'RISK_CONTROL') {
        row.blocked = true;
        row.notes.push(`出口受限 ${body.error.code}: ${body.error.message}`);
      } else fail(`解析失败 ${body.error?.code}: ${body.error?.message}`);
    } else data = body.data;
  } catch (e) {
    fail(`请求异常 ${(e as Error).message}`);
  }
  if (!data) continue;
  row.notes.push(`${data.kind} via=${data.via} assets=${data.assets.length}`);
  const videos = data.assets.filter((a) => a.type === 'video');
  const images = data.assets.filter((a) => a.type === 'image');
  if (!videos.length && !images.length) fail('没有任何 video/image 资源');

  // 视频：主链 + 全部档位逐个验；图集：只抽检首张
  const targets: { label: string; url: string; w?: number; h?: number; asset: Asset }[] = [];
  for (const a of videos.slice(0, 1)) {
    targets.push({ label: 'main', url: a.url, w: a.width, h: a.height, asset: a });
    for (const v of a.variants ?? [])
      targets.push({ label: v.ratio, url: v.url, w: v.width, h: v.height, asset: a });
  }
  if (images[0]) targets.push({ label: 'image[0]', url: images[0].url, asset: images[0] });

  const seen = new Set<string>();
  for (const t of targets) {
    const key = `${t.label}|${t.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const bad = await reach(t.url);
    if (bad) {
      fail(`${t.label} 不可达：${bad}`);
      continue;
    }
    if (!PROBE || t.label.startsWith('image')) {
      row.notes.push(`${t.label} ✓reach`);
      continue;
    }
    const real = await probeSize(t.url);
    if (!real) {
      row.notes.push(`${t.label} ✓reach (ffprobe 无画面轨，可能是仅音频/分离轨)`);
      continue;
    }
    row.notes.push(`${t.label} ${real.w}x${real.h}`);
    if (t.w && t.h && (Math.abs(real.w - t.w) > 2 || Math.abs(real.h - t.h) > 2)) {
      fail(`${t.label} 声明 ${t.w}x${t.h} ≠ 实测 ${real.w}x${real.h}`);
    }
    const lh = labelHeight(t.label);
    if (lh && Math.abs(short(real.w, real.h) - lh) > Math.max(16, lh * 0.04)) {
      fail(`${t.label} 档位标签与实测短边不符：实测 ${real.w}x${real.h}`);
    }
  }
  void platform;
}

console.log('\n==== 渠道验证结果 ====');
for (const r of rows) {
  console.log(`${r.blocked ? '⏸' : r.ok ? '✅' : '❌'} ${r.name}`);
  console.log(`   ${r.notes.join(' | ')}`);
  for (const i of r.issues) console.log(`   ⚠ ${i}`);
}
const bad = rows.filter((r) => !r.ok).length;
const blocked = rows.filter((r) => r.blocked).length;
console.log(`\n通过 ${rows.length - bad - blocked}/${rows.length}，出口受限 ${blocked}，失败 ${bad}`);
process.exit(bad);
