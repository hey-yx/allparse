import { AppError } from '@/core/errors';
import { proxiedFetch } from '@/core/fetch-proxy';
import type { FetchCtx, MatchResult, PlatformAdapter, RawPayload } from '@/types/platform';
import { hostMatches } from '@/platforms/hosts';
import { parseInstagram, type EmbedShortcodeMedia } from './parse';

/**
 * Instagram（Reels/Post/IGTV，匿名 GraphQL doc_id 通道，2026-10-26 实测）：
 *   GET https://www.instagram.com/                      → Set-Cookie: csrftoken
 *   POST https://www.instagram.com/graphql/query        → data.xdt_api__v1__media__shortcode__web_info
 *     头：X-IG-App-ID: 936619743392459 + X-CSRFToken + Cookie（csrftoken）
 *     body（x-www-form-urlencoded）：doc_id + variables={"shortcode":...}
 *   - 无效/已删 shortcode 同样返回 200，但带 errors[]（execution error）——按 errors + items 双判
 *   - doc_id 随 IG 前端发版轮换（instaloader 主干跟踪），必须配置化：IG_GRAPHQL_DOC_ID
 *   - 直链（*.fna.fbcdn.net 等）实测无 Referer 要求、URL 无 ip= 绑定，客户端可直接下载
 */

const IG_HOME = 'https://www.instagram.com/';
const GRAPHQL_URL = 'https://www.instagram.com/graphql/query';
const IG_APP_ID = '936619743392459';
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** /reel/<id> /reels/<id> /p/<id> /tv/<id>；shortcode 字母数字下划线连字符 */
const SHORTCODE_RE = /\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)(?:[/?#]|$)/;

/** 每次解析新建 csrftoken（不落进程级状态；匿名 token 无会话语义） */
async function fetchCsrfToken(ctx: FetchCtx): Promise<string> {
  let res: Response;
  try {
    res = await proxiedFetch(IG_HOME, {
      method: 'GET',
      headers: { 'user-agent': UA, accept: 'text/html' },
      redirect: 'manual',
      proxy: ctx.proxyUrl,
      signal: ctx.signal,
      impersonate: 'chrome',
    });
  } catch (e) {
    // 网络层瞬态失败（ECONNRESET 等）归一成 UPSTREAM_ERROR：parse.service 的瞬态重试才接得住
    throw new AppError('UPSTREAM_ERROR', 'Instagram csrftoken 请求网络失败（瞬态重试）', {
      cause: e instanceof Error ? e.message : String(e),
    });
  }
  await res.body?.cancel();
  const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const token = cookies.map((c) => c.match(/csrftoken=([^;]+)/)?.[1]).find((t): t is string => !!t);
  if (!token) {
    throw new AppError('UPSTREAM_ERROR', 'Instagram 未返回 csrftoken（可能被风控/登录墙拦截）', {
      status: res.status,
    });
  }
  return token;
}

/** 从 embed/captioned 页面提取内嵌 JSON（2026-12-10 实测 GraphQL 401 限流时可用，免登录） */
function extractEmbedShortcodeMedia(html: string, shortcode: string): EmbedShortcodeMedia {
  const m = html.match(/"contextJSON":"((?:\\.|[^"\\])*)"/);
  if (m?.[1]) {
    try {
      const outer = JSON.parse(`"${m[1]}"`) as string;
      const parsed = JSON.parse(outer) as { gql_data?: { shortcode_media?: EmbedShortcodeMedia | null } };
      if (parsed?.gql_data?.shortcode_media) return parsed.gql_data.shortcode_media;
    } catch {
      /* 落到下方缺失判断 */
    }
  }
  if (/Post isn['’]t available|Sorry, this page isn['’]t available/i.test(html)) {
    throw new AppError('CONTENT_NOT_FOUND', 'Instagram 作品不存在或已删除', { shortcode });
  }
  throw new AppError('UPSTREAM_CHANGED', 'Instagram embed 页面未包含 shortcode_media', { shortcode });
}

async function fetchViaEmbedHttp(input: MatchResult, url: URL, ctx: FetchCtx): Promise<RawPayload> {
  const seg = url.pathname.includes('/reel/') || url.pathname.includes('/reels/') ? 'reel' : 'p';
  const embedUrl = `https://www.instagram.com/${seg}/${input.id}/embed/captioned/`;
  const res = await proxiedFetch(embedUrl, {
    method: 'GET',
    headers: {
      'user-agent': UA,
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'en-US,en;q=0.9',
      'sec-fetch-dest': 'iframe',
      'sec-fetch-mode': 'navigate',
    },
    proxy: ctx.proxyUrl,
    signal: ctx.signal,
    impersonate: 'chrome',
  });
  if (res.status === 429) {
    await res.body?.cancel();
    throw new AppError('RATE_LIMITED', 'Instagram embed 限流，请稍后再试', { shortcode: input.id });
  }
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new AppError('UPSTREAM_ERROR', `Instagram embed HTTP ${res.status}`, { shortcode: input.id });
  }
  const html = await res.text();
  const media = extractEmbedShortcodeMedia(html, input.id);
  return {
    via: 'html-embedded-json',
    channel: 'http',
    fetchedAt: Math.floor(Date.now() / 1000),
    body: media,
  };
}

export async function fetchViaGraphql(input: MatchResult, ctx: FetchCtx): Promise<RawPayload> {
  const docId = ctx.instagramDocId!;
  const token = await fetchCsrfToken(ctx);
  let res: Response;
  try {
    res = await proxiedFetch(GRAPHQL_URL, {
      method: 'POST',
      headers: {
        'user-agent': UA,
        'content-type': 'application/x-www-form-urlencoded',
        'x-ig-app-id': IG_APP_ID,
        'x-csrftoken': token,
        cookie: `csrftoken=${token}`,
      },
      body: new URLSearchParams({
        doc_id: docId,
        variables: JSON.stringify({
          shortcode: input.id,
          __relay_internal__pv__PolarisAIGMMediaWebLabelEnabledrelayprovider: false,
        }),
      }),
      proxy: ctx.proxyUrl,
      signal: ctx.signal,
      impersonate: 'chrome',
    });
  } catch (e) {
    throw new AppError('UPSTREAM_ERROR', 'Instagram GraphQL 网络失败（瞬态重试）', {
      shortcode: input.id,
      cause: e instanceof Error ? e.message : String(e),
    });
  }
  const text = await res.text();
  if (res.status === 429) {
    throw new AppError('RATE_LIMITED', 'Instagram GraphQL 限流，请稍后再试', { shortcode: input.id });
  }
  // 匿名口子被按 IP 软封：401 + {"message":"Please wait a few minutes...","require_login":true}（2026-12-10 实测）。
  // 这是出口 IP 被限流/风控，不是接口坏了——如实归类，运维才知道该换出口而不是查 doc_id
  if (res.status === 401 || res.status === 403) {
    const waitMsg = /wait a few minutes/i.test(text);
    throw new AppError(
      waitMsg ? 'RATE_LIMITED' : 'RISK_CONTROL',
      waitMsg
        ? 'Instagram 对当前出口 IP 限流（Please wait a few minutes），请稍后重试或更换出口'
        : `Instagram 风控拦截（HTTP ${res.status}，需登录）`,
      { shortcode: input.id, status: res.status, body: text.slice(0, 120) },
    );
  }
  if (res.status !== 200) {
    throw new AppError('UPSTREAM_ERROR', `Instagram GraphQL HTTP ${res.status}`, {
      shortcode: input.id,
      body: text.slice(0, 120),
    });
  }
  let body: unknown;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    throw new AppError('UPSTREAM_CHANGED', 'Instagram GraphQL 返回非 JSON（可能落到登录页 HTML）', {
      shortcode: input.id,
    });
  }
  return { via: 'api', channel: 'http', fetchedAt: Math.floor(Date.now() / 1000), body };
}

const FALLBACK_CODES = new Set(['RATE_LIMITED', 'RISK_CONTROL', 'UPSTREAM_ERROR', 'UPSTREAM_CHANGED']);

export const instagramAdapter: PlatformAdapter = {
  platform: 'instagram',
  description: 'Instagram：匿名 GraphQL 主通道 + 纯 HTTP embed 兜底（免登录免浏览器），Reels/Post/IGTV 直链',
  hosts: ['instagram.com', 'instagr.am'],
  capabilities: { http: true, browser: false, tlsImpersonation: true, kinds: ['video', 'album'] },

  match(url: URL): MatchResult | null {
    if (!hostMatches(url.hostname, 'instagram.com') && !hostMatches(url.hostname, 'instagr.am')) {
      return null;
    }
    const m = url.pathname.match(SHORTCODE_RE);
    const code = m?.[1];
    if (!code) return null;
    const kind = m[0]!.startsWith('/p/') ? 'unknown' : 'video';
    return { platform: 'instagram', id: code, kind, needsResolve: false };
  },

  async fetch(input: MatchResult, url: URL, ctx: FetchCtx): Promise<RawPayload> {
    if (!ctx.instagramDocId) {
      return fetchViaEmbedHttp(input, url, ctx);
    }
    try {
      return await fetchViaGraphql(input, ctx);
    } catch (err) {
      const canFallback = err instanceof AppError && FALLBACK_CODES.has(err.code) && !ctx.signal.aborted;
      if (!canFallback) throw err;
      ctx.logger.warn('instagram graphql blocked, falling back to embed http', {
        shortcode: input.id,
        code: err.code,
      });
      try {
        return await fetchViaEmbedHttp(input, url, ctx);
      } catch (embedErr) {
        // 若 embed 也失败且不是明确的内容不存在/限流，保留 GraphQL 的 RATE_LIMITED/RISK_CONTROL 归因以便出口轮换
        if (
          (err.code === 'RATE_LIMITED' || err.code === 'RISK_CONTROL') &&
          embedErr instanceof AppError &&
          embedErr.code !== 'CONTENT_NOT_FOUND' &&
          embedErr.code !== 'RATE_LIMITED'
        ) {
          throw err;
        }
        throw embedErr;
      }
    }
  },

  parse: parseInstagram,
};
