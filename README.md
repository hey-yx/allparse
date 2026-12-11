<div align="center">

<img src="assets/cover.png" alt="ALLParse 封面" width="840" />

# ALLParse

**简体中文 | [English](README.en.md)**

*短视频解析 API：给一条分享链接，返回无水印视频或图集直链。*

[![CI](https://github.com/hey-yx/allparse/actions/workflows/test.yml/badge.svg)](https://github.com/hey-yx/allparse/actions/workflows/test.yml)
[![Coverage](https://img.shields.io/coveralls/github/hey-yx/allparse/main?style=flat-square&label=Coverage)](https://coveralls.io/github/hey-yx/allparse)
[![Bun](https://img.shields.io/badge/Bun-1.2%2B-000000?style=flat-square&logo=bun&logoColor=white)](https://bun.sh)
[![License](https://img.shields.io/badge/License-Apache%202.0-1f6feb?style=flat-square)](LICENSE)

[在线预览][nav-demo] • [后台管理][nav-admin] • [支持平台][nav-platforms] • [快速开始][nav-start] • [API 概览][nav-api] • [常用配置][nav-config] • [文档][nav-docs]

</div>

ALLParse 是一个面向 9 个主流内容平台的无水印解析服务与可视化管理台。默认返回直链（客户端不带 Referer 即可下载），服务器零带宽；纯 HTTP 主通道无浏览器依赖，遇到风控自动降级浏览器兜底，并支持一条命令 Docker 部署。

> [!NOTE]
> 本项目只做链接解析：接收分享链接并返回直链地址，不存储、不转存任何媒体内容。请仅解析自己有权访问的内容（个人作品或已获授权素材），使用行为由使用者自行负责。文中平台名称与商标归各自所有者。

## 在线预览

- 管理台：https://hey-yx.com/allparse/
- API 基地址：https://hey-yx.com/allparse/api
- 演示账号与密码：`admin` / `allparse-admin`

> [!TIP]
> 在线演示站已开启**生产预览模式**（仅限只读查看，禁止修改密钥与系统设置；持有解锁密码可切换为完整管理模式）。如需测试解析效果，可直接在「测试台」输入分享链接体验。

## 后台管理

内置 React 管理台（`admin/`），开箱即用，支持 Altcha 人机验证登录、亮/暗色主题切换与生产预览只读保护：

<p align="center"><img src="assets/ui-workbench.png" alt="解析工作台" width="32.5%" /><img src="assets/ui-metrics.png" alt="运行指标" width="32.5%" /><img src="assets/ui-status.png" alt="服务状态" width="32.5%" /></p>

| 模块 | 核心能力 |
|---|---|
| 解析工作台 | 实时查看最近解析任务，按状态筛选异常记录，展示解析通道与耗时，支持一键复制原链接 |
| 运行指标 | 24 小时 / 7 天 / 30 天请求量、缓存命中率、成功请求 P95 延迟与各平台调用分布 |
| 服务状态 | 内置端点可用性拨测，记录最近 30 次健康检查心跳与响应延迟 |
| API 密钥 | 签发与吊销 `ak_live_...` 密钥，按 `parse:read`、`media:proxy` 分配细粒度权限并统计用量 |
| 测试台 | 粘贴分享链接在线试跑，直接预览无水印视频/图集直链与完整 JSON 响应 |
| 接口文档 | 内置完整接口参数、错误码说明与在线调试能力 |
| 系统设置 | 可视化热更新海外出站代理池、`/media` 流式中转、API Key 鉴权、浏览器兜底与 `IG_GRAPHQL_DOC_ID` |
| 预览与解锁 | 开启 `PREVIEW_MODE=true` 后默认只读并脱敏敏感凭据；输入 `ADMIN_UNLOCK_PASSWORD` 可在当前会话解锁完整管理权限 |

## 支持平台

| 平台 | 解析通道 | 支持内容 | 说明 |
|---|---|---|---|
| 抖音 | 三级降级：零签名接口 → 纯 HTTP 签名 → 浏览器兜底 | 视频、图集、实况照片 | 四档清晰度（540p / 720p / 1080p / 原片，原片可达 4K） |
| 小红书 | 纯 HTTP 主通道，风控时自动降级浏览器 | 笔记视频、图集原图 | 视频优先 h264 master 流 |
| 快手 | 纯 HTTP（短链展开 + 分享页数据） | 视频、图集 | 零 Cookie，最高档为主链 |
| B 站 | 纯 HTTP（view + playurl） | 多 P 视频、DASH 音视频 | 匿名可取 360P 至 1080P（4K/HDR 需登录态）；直链须带 Referer，默认自动改走 `/media` 流式中转 |
| 微博 | 纯 HTTP（匿名接口 + 直链换算） | 视频、图集 | 多档服务端清晰度 |
| X / Twitter | 纯 HTTP（公开 syndication 接口） | 视频、GIF、图集 | 免签名，含 mp4 多码率与 HLS |
| YouTube | 纯 API（innertube 自动切端） | 视频、Shorts（144p 至 4K） | 直链绑解析出口 IP，自动经 `/media` 中转 |
| Instagram | 匿名 GraphQL + 纯 HTTP `embed` 兜底 | Reels、Post、IGTV、图集 | 免配 `IG_GRAPHQL_DOC_ID` 也可直接走 `embed` 解析公开作品 |
| TikTok | 纯 HTTP 公开接口 | 无水印视频、图集、音乐 | 提供标准与高清双档 |

解析结果中的 `via` 字段会如实标注本次使用的通道（`http`、`http-l2` 或 `browser`）。国内平台默认直连，海外平台可按需配置出站代理。

## 快速开始

### 本地运行

前置条件：安装 [Bun](https://bun.sh) 1.2+。

```bash
git clone https://github.com/hey-yx/allparse.git
cd allparse
cp .env.example .env                 # 可选；不复制也会使用内置默认配置直接启动
bun install
bun dev                              # 启动后端（默认端口 7777）
curl http://127.0.0.1:7777/health    # 返回 {"status":"ok",...} 即就绪
```

如需本地启动管理台：

```bash
cd admin && bun install && bun run dev
```

调用 `/parse` 接口（本地调试若不想校验密钥，可设置 `REQUIRE_API_KEY=false`）：

```bash
curl -X POST http://127.0.0.1:7777/parse \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <API_KEY>' \
  -d '{"url": "<分享链接>"}'
```

返回的 `data.assets[].url` 即为无水印直链。

### Docker 部署

```bash
cp .env.example .env   # 可选；不创建 .env 也能直接启动，生产环境建议修改 ADMIN_PASSWORD
docker compose up -d --build
```

默认暴露 `7777` 端口（可通过 `APP_PORT=7778 docker compose up -d --build` 修改）。镜像基于 `alpine:3.22` 多阶段构建，默认不含 Chromium（纯 HTTP 轻量镜像）；如需启用浏览器兜底，可传 `--build-arg WITH_CHROMIUM=true` 构建。

## API 概览

所有响应遵循统一 JSON 信封格式：

```json
{ "success": true, "data": { ... } }
{ "success": false, "data": null, "error": { "code": "RISK_CONTROL", "message": "..." } }
```

| 端点 | 用途 | 说明 |
|---|---|---|
| `POST /parse` / `GET /parse?url=` | 链接解析主接口 | 自动展开短链并缓存结果（最长 30 分钟），默认按 IP 限流 30 次/分钟 |
| `GET /media?u=&exp=&sig=` | 可选流式中转 | 需配置 `PROXY_SECRET` 启用；用于 YouTube 绑 IP 直链中转或强制下载文件名 |
| `GET /health` / `GET /ready` | 存活与就绪探针 | 供容器健康检查与负载均衡探测使用 |
| `GET /platforms` | 平台能力清单 | 返回已注册平台名称、支持域名与能力声明 |
| `GET /metrics` | Prometheus 指标 | 输出解析次数、耗时、缓存命中、通道降级与熔断状态 |

完整调用示例、清晰度选择、DASH 音视频合成、`/media` HMAC 签名与错误码处置请查看 [`docs/调用案例.md`](docs/调用案例.md)。

## 常用配置

全部配置通过环境变量注入，完整模板见 [`.env.example`](.env.example)：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `7777` | 服务监听端口 |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | `admin` / `allparse-admin` | 管理台登录账号与密码（生产部署请务必修改） |
| `PREVIEW_MODE` | `false` | 生产预览模式（`true` 时管理台默认只读并脱敏敏感设置，禁止创建/吊销密钥与改配置） |
| `ADMIN_UNLOCK_PASSWORD` | 未配置 | 非预览模式解锁密码（开启 `PREVIEW_MODE` 后输入此密码可解锁完整管理权限） |
| `REQUIRE_API_KEY` | 运行时开启 | 是否强制 `/parse` 校验 API Key（设 `false` 可关闭） |
| `BROWSER_FALLBACK` | `on` | 浏览器兜底总开关；设 `off` 仅走纯 HTTP，可节省 400-600 MB 内存 |
| `PROXY_SECRET` | 启动自动生成 | `/media` 中转签名密钥；免配即生效，固定配置可避免重启后旧中转链接失效（设 `MEDIA_PROXY=off` 可关闭） |
| `IG_GRAPHQL_DOC_ID` | 未配置 | Instagram 匿名 GraphQL 的 `doc_id` |
| `PROXY_<PLATFORM>` / `HTTPS_PROXY` | 未配置 | 海外平台出站代理（如 `PROXY_YOUTUBE`），支持逗号分隔多出口池（遇限流/风控自动冷却轮换），国内平台直连不受影响 |

## 本地开发与文档

```bash
bun test              # 运行离线回归与浏览器兜底测试
bun run typecheck     # TypeScript 类型检查
bun run test:status   # 一键查看格式、类型、单测与覆盖率状态
```

- [`docs/调用案例.md`](docs/调用案例.md)：各平台调用示例、签名算法与错误码处置
- [`docs/详解-原理与使用.md`](docs/详解-原理与使用.md)：风控降级、熔断策略与排错指南
- [`docs/开发者指南.md`](docs/开发者指南.md)：代码架构、平台插件开发规范与指标说明
- [`docs/research/`](docs/research/)：各平台 API 调研与实测记录

[nav-demo]: #在线预览
[nav-admin]: #后台管理
[nav-platforms]: #支持平台
[nav-start]: #快速开始
[nav-api]: #api-概览
[nav-config]: #常用配置
[nav-docs]: #本地开发与文档
