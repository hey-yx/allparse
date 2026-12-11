<div align="center">

<img src="assets/cover.png" alt="ALLParse cover" width="840" />

# ALLParse

**[简体中文](README.md) | English**

*Short-video parsing API: give it a share link, get watermark-free video or photo-album direct links back.*

[![CI](https://github.com/hey-yx/allparse/actions/workflows/test.yml/badge.svg)](https://github.com/hey-yx/allparse/actions/workflows/test.yml)
[![Coverage](https://img.shields.io/coveralls/github/hey-yx/allparse/main?style=flat-square&label=Coverage)](https://coveralls.io/github/hey-yx/allparse)
[![Bun](https://img.shields.io/badge/Bun-1.2%2B-000000?style=flat-square&logo=bun&logoColor=white)](https://bun.sh)
[![License](https://img.shields.io/badge/License-Apache%202.0-1f6feb?style=flat-square)](LICENSE)

[Live Demo](#live-demo) • [Admin Console](#admin-console) • [Platforms](#platforms) • [Quick Start](#quick-start) • [API Overview](#api-overview) • [Configuration](#configuration) • [Docs](#development--docs)

</div>

ALLParse is a watermark-free media parsing API and visual admin console supporting 9 major platforms. By default it returns direct links (clients download without a `Referer` header) so your server carries zero media bandwidth. Primary channels run over pure HTTP with zero browser dependency, falling back to a headless browser only when risk control hits, and ship in a single Docker command.

> [!NOTE]
> This project only resolves links: it accepts a share link and returns direct-link addresses, storing or re-hosting nothing. Only parse content you have the right to access (your own works or licensed material); you are responsible for how you use it. Platform names and trademarks belong to their respective owners.

## Live Demo

- Admin Console: https://hey-yx.com/allparse/
- API Base URL: https://hey-yx.com/allparse/api
- Demo Credentials: `admin` / `allparse-admin`

> [!TIP]
> The live demo runs in **Production Preview Mode** (read-only; key issuance and system settings edits are disabled unless unlocked with the unlock password). You can test share links directly in **测试台**.

## Admin Console

Built-in React admin console (`admin/`), ready out of the box with Altcha challenge login, light/dark theme switching, and production preview protection:

<p align="center"><img src="assets/ui-workbench.png" alt="Parse Workbench" width="32.5%" /><img src="assets/ui-metrics.png" alt="Metrics" width="32.5%" /><img src="assets/ui-status.png" alt="Service Status" width="32.5%" /></p>

| Panel | Capabilities |
|---|---|
| Parse Workbench | Live queue of recent parse tasks, error filtering, channel/latency inspection, and one-click link copy |
| Metrics | 24h / 7d / 30d request volume, cache hit rate, successful-parse P95 latency, and per-platform breakdown |
| Service Status | Built-in endpoint probing tracking the last 30 health checks and response latencies |
| API Keys | Issue and revoke `ak_live_...` keys with `parse:read` / `media:proxy` scopes and usage tracking |
| Test Bench | Paste a share link to run live parses and preview direct media links alongside the full JSON response |
| API Docs | Built-in endpoint reference, error code guide, and interactive request testing |
| System Settings | Hot-reload outbound proxy pool, `/media` relay, API Key enforcement, browser fallback, and `IG_GRAPHQL_DOC_ID` |
| Preview & Unlock | `PREVIEW_MODE=true` enforces read-only mode and masks secrets; enter `ADMIN_UNLOCK_PASSWORD` to unlock full access for the active session |

## Platforms

| Platform | Channel | Content | Notes |
|---|---|---|---|
| Douyin | Three-tier downgrade: signature-free API → pure HTTP signed → browser fallback | Video, photo albums, live photos | Four quality tiers (540p / 720p / 1080p / original, original can reach 4K) |
| Xiaohongshu (RedNote) | Pure HTTP primary; automatic browser fallback on risk control | Note videos, original album images | Video prefers h264 master stream |
| Kuaishou | Pure HTTP (short-link expansion + share-page data) | Video, photo albums | Zero cookies; top tier as primary URL |
| Bilibili | Pure HTTP (view + playurl) | Multi-part videos, DASH audio/video | 360P to 1080P anonymously (4K/HDR needs login); direct links require a `Referer` and are automatically routed via `/media` relay |
| Weibo | Pure HTTP (anonymous API + video URL conversion) | Video, photo albums | Multiple server-provided resolutions |
| X / Twitter | Pure HTTP (public syndication endpoint) | Video, GIF, photo albums | Signature-free; mp4 bitrates + HLS fallback |
| YouTube | Pure API (innertube with automatic client fallback) | Video, Shorts (144p to 4K) | Direct links are IP-bound and routed via `/media` relay |
| Instagram | Anonymous GraphQL + pure HTTP `embed` fallback | Reels, Post, IGTV, photo albums | Works out of the box via `embed` even without `IG_GRAPHQL_DOC_ID` |
| TikTok | Pure HTTP public API | Watermark-free video, albums, music | Standard and HD tiers |

Every response's `via` field reports the channel used (`http`, `http-l2`, or `browser`). Domestic platforms connect directly; overseas platforms can use an outbound proxy.

## Quick Start

### Local Setup

Prerequisites: [Bun](https://bun.sh) 1.2+.

```bash
git clone https://github.com/hey-yx/allparse.git
cd allparse
cp .env.example .env                 # optional; built-in defaults work out of the box
bun install
bun dev                              # start backend (default port 7777)
curl http://127.0.0.1:7777/health    # returns {"status":"ok",...} when ready
```

To run the admin console locally:

```bash
cd admin && bun install && bun run dev
```

Call `/parse` (set `REQUIRE_API_KEY=false` to skip API key checks during local debugging):

```bash
curl -X POST http://127.0.0.1:7777/parse \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <API_KEY>' \
  -d '{"url": "<share link>"}'
```

`data.assets[].url` in the response is the watermark-free direct link.

### Docker Deployment

```bash
cp .env.example .env   # optional; starts with built-in defaults if omitted (change ADMIN_PASSWORD in production)
docker compose up -d --build
```

Exposes port `7777` by default (override with `APP_PORT=7778 docker compose up -d --build`). Multi-stage `alpine:3.22` image, pure-HTTP by default without Chromium; pass `--build-arg WITH_CHROMIUM=true` if browser fallback is needed.

## API Overview

All responses use a unified JSON envelope:

```json
{ "success": true, "data": { ... } }
{ "success": false, "data": null, "error": { "code": "RISK_CONTROL", "message": "..." } }
```

| Endpoint | Purpose | Notes |
|---|---|---|
| `POST /parse` / `GET /parse?url=` | Main parse endpoint | Expands short links, caches up to 30 min, rate-limited to 30 req/min per IP |
| `GET /media?u=&exp=&sig=` | Optional streaming relay | Requires `PROXY_SECRET`; relays IP-bound YouTube links or forces download filenames |
| `GET /health` / `GET /ready` | Liveness & readiness probes | For container health checks and load balancers |
| `GET /platforms` | Platform registry | Lists registered platforms, domains, and capabilities |
| `GET /metrics` | Prometheus metrics | Exposes parse counts, latency, cache hits, downgrades, and breaker state |

For full examples, quality selection, DASH muxing, `/media` HMAC signing, and error handling, see [`docs/调用案例.md`](docs/调用案例.md) (Chinese).

## Configuration

All settings use environment variables; see [`.env.example`](.env.example) for the full annotated template:

| Variable | Default | Description |
|---|---|---|
| `PORT` | `7777` | HTTP listen port |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | `admin` / `allparse-admin` | Admin console credentials (change in production) |
| `PREVIEW_MODE` | `false` | Production preview mode (`true` makes admin console read-only and masks sensitive settings) |
| `ADMIN_UNLOCK_PASSWORD` | unset | Password to unlock full admin mode from preview mode |
| `REQUIRE_API_KEY` | on in runtime | Enforce API Key on `/parse` (set `false` to disable) |
| `BROWSER_FALLBACK` | `on` | Browser fallback switch; `off` forces pure HTTP everywhere (saves 400-600 MB RAM) |
| `PROXY_SECRET` | auto-generated | Signing secret for `/media` relay; works out of the box without config, or set a fixed secret to persist relay URLs across restarts (`MEDIA_PROXY=off` disables) |
| `IG_GRAPHQL_DOC_ID` | unset | Instagram anonymous GraphQL `doc_id` |
| `PROXY_<PLATFORM>` / `HTTPS_PROXY` | unset | Outbound proxy for overseas platforms (e.g. `PROXY_YOUTUBE`); supports comma-separated proxy pool with auto-cooldown rotation on rate-limit/risk-control; domestic platforms stay direct |

## Development & Docs

```bash
bun test              # run offline regression & browser fallback tests
bun run typecheck     # TypeScript typecheck
bun run test:status   # check formatting, types, tests, and coverage in one command
```

- [`docs/调用案例.md`](docs/调用案例.md): Usage examples, HMAC signing, and error handling (Chinese)
- [`docs/详解-原理与使用.md`](docs/详解-原理与使用.md): Risk-control downgrades, circuit breaking, and troubleshooting (Chinese)
- [`docs/开发者指南.md`](docs/开发者指南.md): Architecture, platform plugin rules, and metrics guide (Chinese)
- [`docs/research/`](docs/research/): Platform API research and measured notes (Chinese)
