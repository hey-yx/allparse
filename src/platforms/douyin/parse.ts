import { AppError } from '@/core/errors';
import type { AssetVariant, MediaAsset, ParsedAuthor, ParseResult } from '@/types/platform';
import type { RawPayload } from '@/types/platform';
import { buildPlayUrl } from './adapter';

/* ---------- aweme_detail 的最小类型视图（字段路径实测见 docs/research/01 §5） ---------- */

interface UrlList {
  uri?: string;
  url_list?: string[];
  data_size?: number;
  width?: number;
  height?: number;
}

interface AwemeImage {
  uri?: string;
  url_list?: string[];
  download_url_list?: string[];
  width?: number;
  height?: number;
  live_photo_type?: number;
  clip_type?: number;
  video?: { play_addr?: UrlList } | null;
}

interface AwemeDetail {
  aweme_id?: string;
  desc?: string;
  media_type?: number;
  create_time?: number;
  author?: { nickname?: string; sec_uid?: string; avatar_thumb?: UrlList };
  video?: {
    play_addr?: UrlList;
    download_addr?: UrlList;
    cover?: UrlList;
    duration?: number;
    bit_rate?: Array<{
      gear_name?: string;
      bit_rate?: number;
      is_h265?: boolean;
      play_addr?: UrlList;
    }>;
    cdn_url_expired?: number;
  };
  images?: AwemeImage[] | null;
  text_extra?: Array<{ hashtag_name?: string }>;
  filter_detail?: { filter_reason?: string; detail_msg?: string };
}

interface DetailResponse {
  aweme_detail?: AwemeDetail | null;
  filter_detail?: { filter_reason?: string; detail_msg?: string };
}

/* ---------- 工具 ---------- */

function firstUrl(u?: UrlList): string | undefined {
  return u?.url_list?.[0];
}

/** 直链 TTL：视频约 3h、图片约 30 天（实测）。取不到时按保守值 */
function expiresFromDetail(d: AwemeDetail): number | undefined {
  if (d.video?.cdn_url_expired && d.video.cdn_url_expired > 0) return d.video.cdn_url_expired;
  return undefined;
}

function authorOf(d: AwemeDetail): ParsedAuthor {
  return {
    name: d.author?.nickname ?? '',
    id: d.author?.sec_uid,
    avatar: firstUrl(d.author?.avatar_thumb),
  };
}

function tagsOf(d: AwemeDetail): string[] {
  return (d.text_extra ?? []).map((t) => t.hashtag_name).filter((n): n is string => !!n);
}

/* ---------- 视频：play 直链 + variants 档位 ---------- */

function videoAsset(d: AwemeDetail): MediaAsset | null {
  const v = d.video;
  const uri = v?.play_addr?.uri;
  if (!uri) return null;

  const variants: AssetVariant[] = [];
  // bit_rate 是服务端给的转码档。play 接口只认 540p/720p/1080p 三档 ratio（实测 2026-12-10：
  // ratio=1440p 与 4K 档的 gear 都只回 1920x1080），所以只收名字里带 540/720/1080 的档，
  // 且按直链去重（同一 ratio 下 normal/low/adapt 多个 gear 共用一条 URL），优先 normal_*。
  // 1440/4K 档不单列：它们只能经 origin 原片通道拿到。
  const gears = [...(v?.bit_rate ?? [])].sort(
    (x, y) => Number(y.gear_name?.startsWith('normal_')) - Number(x.gear_name?.startsWith('normal_')),
  );
  const seenUrl = new Set<string>();
  for (const g of gears) {
    if (!firstUrl(g.play_addr)) continue;
    const tier = g.gear_name?.match(/_(540|720|1080)_/)?.[1];
    if (!tier) continue;
    const url = buildPlayUrl(uri, `${tier}p`);
    if (seenUrl.has(url)) continue;
    seenUrl.add(url);
    variants.push({
      ratio: g.gear_name!,
      url,
      size: g.play_addr?.data_size,
      width: g.play_addr?.width,
      height: g.play_addr?.height,
      watermark: false,
    });
  }
  variants.sort((x, y) => (y.height ?? 0) - (x.height ?? 0));
  // 原片通道（QuickTime 容器，实测可下）。gear 列表每次请求返回的内容不固定（同一条视频有时带 4K 档、
  // 有时只到 1080），所以只有当转码档里出现 >1080 的档时才声明原片分辨率（取最大档，实测与 4K 源片一致）；
  // 否则原片尺寸未知，不声明，避免虚标。
  const top = (v?.bit_rate ?? []).reduce<{ width: number; height: number } | undefined>((best, g) => {
    const w = g.play_addr?.width ?? 0;
    const h = g.play_addr?.height ?? 0;
    return !best || w * h > best.width * best.height ? { width: w, height: h } : best;
  }, undefined);
  const originKnown = top && Math.min(top.width, top.height) > 1080 ? top : undefined;
  variants.push({
    ratio: 'origin',
    url: buildPlayUrl(uri, 'default'),
    ...(originKnown ? { width: originKnown.width, height: originKnown.height } : {}),
    watermark: false,
  });
  // 带水印的"保存"档（download_addr）不再返回：该直链必须带 Referer 才能下，与"无水印直链"定位不符

  const main1080 = variants.find((x) => /_1080_/.test(x.ratio));
  // 主 URL：play 接口 1080p（实测空 Referer 200）
  return {
    type: 'video',
    url: buildPlayUrl(uri, '1080p'),
    ...(main1080?.size ? { size: main1080.size } : {}),
    // 主链是 ratio=1080p：尺寸取 1080 档的声明值；play_addr 描述的是默认 540p 流，不能拿来标主链
    ...(main1080 ? { width: main1080.width, height: main1080.height } : {}),
    durationMs: v?.duration,
    coverUrl: firstUrl(v?.cover),
    variants,
  };
}

/* ---------- 图集 ---------- */

function imageAssets(d: AwemeDetail): MediaAsset[] {
  return (d.images ?? []).map((img) => {
    const url = img.url_list?.[0];
    const isLive = img.live_photo_type === 1 && img.clip_type === 5;
    return {
      type: 'image',
      url: url ?? '',
      width: img.width,
      height: img.height,
      // 实况照片的 5s 视频（720p 无水印）
      liveClipUrl: isLive ? firstUrl(img.video?.play_addr) : undefined,
      variants: (img.download_url_list?.[0]
        ? [{ ratio: 'watermarked', url: img.download_url_list[0]!, watermark: true }]
        : []) as AssetVariant[],
    } satisfies MediaAsset;
  });
}

/* ---------- 入口：纯函数 ---------- */

export function parseAweme(raw: RawPayload): ParseResult {
  if (raw.via !== 'api') {
    throw new AppError('UPSTREAM_CHANGED', `抖音解析收到未知载荷类型: ${raw.via}`);
  }
  // via 字段如实反映实际通道（L1 → L2 签名 → 浏览器，adapter 降级后标注）
  const via: ParseResult['via'] = raw.channel;
  const body = raw.body as DetailResponse;
  const d: AwemeDetail | null | undefined = body.aweme_detail;
  if (!d) {
    const reason = body.filter_detail?.filter_reason;
    if (reason) {
      // 作品本身不可见（删除/私密/地域），重试无意义
      throw new AppError('CONTENT_RESTRICTED', body.filter_detail?.detail_msg || '作品不可见', {
        filter_reason: reason,
      });
    }
    throw new AppError('CONTENT_NOT_FOUND', '作品不存在或已删除');
  }

  const isAlbum = d.media_type === 2 || (d.images?.length ?? 0) > 0;
  const assets = isAlbum ? imageAssets(d) : [videoAsset(d)].filter((a): a is MediaAsset => a !== null);

  if (assets.length === 0 || assets.every((a) => !a.url)) {
    throw new AppError('UPSTREAM_CHANGED', '抖音返回数据中无可下载资源', { media_type: d.media_type });
  }

  const expiresAt = expiresFromDetail(d);
  const desc = d.desc ?? '';
  return {
    platform: 'douyin',
    id: d.aweme_id ?? '',
    kind: isAlbum ? 'album' : 'video',
    title: desc.split('\n')[0] ?? '',
    description: desc,
    tags: tagsOf(d),
    author: authorOf(d),
    assets,
    expiresAt,
    parsedAt: raw.fetchedAt,
    via,
  };
}
