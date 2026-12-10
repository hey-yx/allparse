import { describe, expect, test } from 'bun:test';
import { parseAweme } from '@/platforms/douyin/parse';
import { AppError } from '@/core/errors';
import type { RawPayload } from '@/types/platform';
import video from '../fixtures/douyin/aweme-video.json';
import album from '../fixtures/douyin/aweme-album.json';
import filtered from '../fixtures/douyin/aweme-filtered.json';

function payload(body: unknown): RawPayload {
  return { via: 'api', fetchedAt: 1_700_000_000, body, channel: 'http' };
}

describe('douyin parseAweme（fixture 回归）', () => {
  test('视频：play 直链 + variants 档位 + 元数据', () => {
    const r = parseAweme(payload(video));
    expect(r.platform).toBe('douyin');
    expect(r.id).toBe('7142091187963399427');
    expect(r.kind).toBe('video');
    expect(r.author.name).toBe('李子尘');
    expect(r.author.id).toStartWith('MS4wLjAB');
    expect(r.title).toContain('救赎之道');

    const asset = r.assets[0]!;
    expect(asset.type).toBe('video');
    // 主 URL 必须是 play 接口形态（空 Referer 可下）
    expect(asset.url).toContain('/aweme/v1/play/?video_id=');
    expect(asset.url).toContain('ratio=1080p');
    expect(asset.durationMs).toBe(14929);
    expect(asset.coverUrl).toBeTruthy();

    // variants：origin 必在；带水印档不再返回（直链须带 Referer，与无水印定位不符）
    const ratios = asset.variants!.map((v) => v.ratio);
    expect(ratios).toContain('origin');
    expect(ratios).not.toContain('watermarked_720p');
    expect(asset.variants!.some((v) => v.watermark)).toBe(false);
    // 同一 ratio 只留一条（normal_* 优先），不出现共用同一 URL 的重复档
    const urls = asset.variants!.map((v) => v.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(ratios).toEqual(['normal_1080_0', 'normal_720_0', 'normal_540_0', 'origin']);
    // 转码档最高只到 1080：原片真实尺寸未知，不声明（实测同一视频的 gear 列表每次返回不固定）
    const origin = asset.variants!.find((v) => v.ratio === 'origin')!;
    expect(origin.width).toBeUndefined();
    expect(origin.height).toBeUndefined();
    // 主链是 ratio=1080p，尺寸取 1080 档（而不是默认 540p 的 play_addr）
    expect([asset.width, asset.height]).toEqual([1920, 1080]);
    expect(asset.url).not.toContain('/mps/logo/');
  });

  test('转码档名带 1440/4K 但 play 只回 1080p：不进 variants，避免画质虚标', () => {
    const d = JSON.parse(JSON.stringify(video)) as { aweme_detail: { video: { bit_rate: unknown[] } } };
    const mk = (gear_name: string, width: number, height: number) => ({
      gear_name,
      play_addr: { uri: 'x', url_list: ['https://x/a'], width, height },
    });
    d.aweme_detail.video.bit_rate.unshift(
      mk('ame_bvc1_vip_direct_vs_r1_adapt_lower_4_1', 3840, 2160),
      mk('ame_bvc1_vip_direct_vs_r1_adapt_lower_1440_1', 2560, 1440),
    );
    const r = parseAweme(payload(d as never));
    const ratios = r.assets[0]!.variants!.map((v) => v.ratio);
    expect(ratios.some((x) => x.includes('_4_') || x.includes('_1440_'))).toBe(false);
    const origin = r.assets[0]!.variants!.find((v) => v.ratio === 'origin')!;
    expect([origin.width, origin.height]).toEqual([3840, 2160]);
  });

  test('图集：40 张图 + 无水印主图 + 带水印 variant', () => {
    const r = parseAweme(payload(album));
    expect(r.kind).toBe('album');
    expect(r.assets).toHaveLength(40);
    const first = r.assets[0]!;
    expect(first.type).toBe('image');
    expect(first.url).toContain('douyinpic.com');
    // 主图无水印模板
    expect(first.url).toContain('tplv-dy-aweme-images');
    const wmVariant = first.variants?.find((v) => v.ratio === 'watermarked');
    expect(wmVariant).toBeDefined();
    expect(wmVariant!.url).toContain('tplv-dy-water');
  });

  test('不可见作品：CONTENT_RESTRICTED + filter_reason', () => {
    try {
      parseAweme(payload(filtered));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      const err = e as AppError;
      expect(err.code).toBe('CONTENT_RESTRICTED');
      expect(err.detail?.filter_reason).toBe('status_self_see');
    }
  });

  test('aweme_detail 为 null 且无 filter：CONTENT_NOT_FOUND', () => {
    try {
      parseAweme(payload({ aweme_detail: null, status_code: 0 }));
      expect.unreachable();
    } catch (e) {
      expect((e as AppError).code).toBe('CONTENT_NOT_FOUND');
    }
  });

  test('资源全空：UPSTREAM_CHANGED（不许静默返回空数组）', () => {
    try {
      parseAweme(
        payload({ aweme_detail: { aweme_id: '1', media_type: 4, images: null, video: {} }, status_code: 0 }),
      );
      expect.unreachable();
    } catch (e) {
      expect((e as AppError).code).toBe('UPSTREAM_CHANGED');
    }
  });
});
