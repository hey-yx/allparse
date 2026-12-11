import { isApiKeyRequired } from '@/services/api-keys';

export interface ConditionResult {
  expr: string;
  passed: boolean;
}

export interface ProbeSample {
  at: number;
  ok: boolean;
  status: number;
  ms: number;
  conditions: ConditionResult[];
}

export interface StatusEndpointView {
  id: string;
  name: string;
  group: string;
  method: 'GET' | 'POST';
  path: string;
  intervalSec: number;
  healthy: boolean;
  uptimePct: number;
  avgMs: number;
  lastMs: number;
  lastStatus: number;
  lastCheckedAt: number | null;
  lastConditions: ConditionResult[];
  history: ProbeSample[];
}

interface ProbeSpec {
  id: string;
  name: string;
  group: string;
  method: 'GET' | 'POST';
  path: string;
  intervalSec: number;
  buildRequest: () => Request;
  evaluate: (status: number, ms: number, text: string, json: unknown) => ConditionResult[];
}

const MAX_HISTORY = 30;

const SPECS: ProbeSpec[] = [
  {
    id: 'health',
    name: '存活检查',
    group: '核心',
    method: 'GET',
    path: '/health',
    intervalSec: 30,
    buildRequest: () => new Request('http://internal/health'),
    evaluate: (status, ms, _text, json) => {
      const body = json as { status?: string } | null;
      return [
        { expr: '[STATUS] == 200', passed: status === 200 },
        { expr: '[BODY].status == ok', passed: body?.status === 'ok' },
        { expr: '[RESPONSE_TIME] < 300', passed: ms < 300 },
      ];
    },
  },
  {
    id: 'ready',
    name: '就绪检查',
    group: '核心',
    method: 'GET',
    path: '/ready',
    intervalSec: 60,
    buildRequest: () => new Request('http://internal/ready'),
    evaluate: (status, _ms, _text, json) => {
      const body = json as { status?: string; platforms?: number } | null;
      return [
        { expr: '[STATUS] == 200', passed: status === 200 },
        { expr: '[BODY].status == ready', passed: body?.status === 'ready' },
        { expr: '[BODY].platforms >= 9', passed: (body?.platforms ?? 0) >= 9 },
      ];
    },
  },
  {
    id: 'metrics',
    name: '指标端点',
    group: '核心',
    method: 'GET',
    path: '/metrics',
    intervalSec: 300,
    buildRequest: () => new Request('http://internal/metrics'),
    evaluate: (status, _ms, text) => [
      { expr: '[STATUS] == 200', passed: status === 200 },
      { expr: '[BODY] contains parse_total', passed: text.includes('parse_total') },
      { expr: '[BODY] contains upstream_error_total', passed: text.includes('upstream_error_total') },
      { expr: '[BODY] contains channel_breaker_open', passed: text.includes('channel_breaker_open') },
      { expr: '[BODY] contains channel_downgrade_total', passed: text.includes('channel_downgrade_total') },
    ],
  },
  {
    id: 'parse-auth',
    name: '解析接口鉴权拦截',
    group: '安全',
    method: 'POST',
    path: '/parse',
    intervalSec: 300,
    buildRequest: () =>
      new Request('http://internal/parse', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '127.0.0.250', 'x-allparse-probe': '1' },
        body: JSON.stringify({ url: 'https://v.douyin.com/probe/' }),
      }),
    evaluate: (status, _ms, _text, json) => {
      if (!isApiKeyRequired()) {
        return [{ expr: 'REQUIRE_API_KEY == false（已关闭密钥校验）', passed: true }];
      }
      const body = json as { success?: boolean; error?: { code?: string } } | null;
      return [
        { expr: '[STATUS] == 401', passed: status === 401 },
        { expr: '[BODY].success == false', passed: body?.success === false },
        { expr: '[BODY].error.code == API_KEY_REQUIRED', passed: body?.error?.code === 'API_KEY_REQUIRED' },
      ];
    },
  },
  {
    id: 'platforms',
    name: '平台清单',
    group: '平台',
    method: 'GET',
    path: '/platforms',
    intervalSec: 300,
    buildRequest: () => new Request('http://internal/platforms'),
    evaluate: (status, _ms, _text, json) => {
      const body = json as { data?: unknown[] } | null;
      return [
        { expr: '[STATUS] == 200', passed: status === 200 },
        { expr: 'len([BODY].data) >= 9', passed: Array.isArray(body?.data) && body.data.length >= 9 },
      ];
    },
  },
  {
    id: 'douyin-signer',
    name: '抖音签名通道',
    group: '平台',
    method: 'GET',
    path: '/platforms',
    intervalSec: 300,
    buildRequest: () => new Request('http://internal/platforms'),
    evaluate: (_status, _ms, _text, json) => {
      const body = json as {
        data?: Array<{ platform?: string; signers?: Array<{ available?: boolean; version?: string }> }>;
      } | null;
      const first = body?.data?.[0];
      const signer = first?.signers?.[0];
      return [
        { expr: '[BODY].data[0].platform == douyin', passed: first?.platform === 'douyin' },
        { expr: '[BODY].data[0].signers[0].available == true', passed: signer?.available === true },
        { expr: 'len([BODY].data[0].signers[0].version) > 0', passed: Boolean(signer?.version) },
      ];
    },
  },
  {
    id: 'media-guard',
    name: '媒体中转签名校验',
    group: '安全',
    method: 'GET',
    path: '/media',
    intervalSec: 600,
    buildRequest: () =>
      new Request(
        'http://internal/media?u=aHR0cHM6Ly9leGFtcGxlLmNvbS9hLm1wNA&exp=9999999999&sig=00000000000000000000000000000000',
      ),
    evaluate: (status, _ms, _text, json) => {
      const body = json as { error?: { code?: string } } | null;
      const code = body?.error?.code ?? '';
      const valid =
        (status === 501 && code === 'MEDIA_PROXY_DISABLED') ||
        (status === 403 && code === 'MEDIA_BAD_SIGNATURE');
      return [
        { expr: '[STATUS] in [403, 501]', passed: status === 403 || status === 501 },
        { expr: '未签名请求被正确拦截或未启用', passed: valid },
      ];
    },
  },
];

type RequestRunner = (req: Request) => Promise<Response>;

const histories = new Map<string, ProbeSample[]>();
let registeredRunner: RequestRunner | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

export function bindStatusRunner(runner: RequestRunner): void {
  registeredRunner = runner;
  if (process.env.NODE_ENV !== 'test' && !pollTimer) {
    void runStatusProbeCycle();
    pollTimer = setInterval(() => {
      void runStatusProbeCycle();
    }, 60_000);
  }
}

export async function runStatusProbeCycle(): Promise<StatusEndpointView[]> {
  if (!registeredRunner) return getStatusSnapshot();
  for (const spec of SPECS) {
    if (spec.id === 'parse-auth' && !isApiKeyRequired()) {
      const conditions = spec.evaluate(200, 1, '', null);
      const list = histories.get(spec.id) ?? [];
      list.push({ at: Date.now(), ok: true, status: 200, ms: 1, conditions });
      if (list.length > MAX_HISTORY) {
        list.splice(0, list.length - MAX_HISTORY);
      }
      histories.set(spec.id, list);
      continue;
    }
    const started = performance.now();
    let status = 0;
    let text = '';
    let json: unknown = null;
    try {
      const res = await registeredRunner(spec.buildRequest());
      status = res.status;
      text = await res.text();
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    } catch {
      status = 0;
    }
    const ms = Math.max(1, Math.round(performance.now() - started));
    const conditions = spec.evaluate(status, ms, text, json);
    const ok = conditions.every((c) => c.passed);
    const list = histories.get(spec.id) ?? [];
    list.push({ at: Date.now(), ok, status, ms, conditions });
    if (list.length > MAX_HISTORY) {
      list.splice(0, list.length - MAX_HISTORY);
    }
    histories.set(spec.id, list);
  }
  return getStatusSnapshot();
}

export function getStatusSnapshot(): StatusEndpointView[] {
  return SPECS.map((spec) => {
    const history = histories.get(spec.id) ?? [];
    const latest = history[history.length - 1];
    const okCount = history.filter((item) => item.ok).length;
    const avgMs =
      history.length > 0 ? Math.round(history.reduce((sum, item) => sum + item.ms, 0) / history.length) : 0;

    return {
      id: spec.id,
      name: spec.name,
      group: spec.group,
      method: spec.method,
      path: spec.path,
      intervalSec: spec.intervalSec,
      healthy: latest ? latest.ok : true,
      uptimePct: history.length > 0 ? Math.round((okCount / history.length) * 1000) / 10 : 100,
      avgMs,
      lastMs: latest?.ms ?? 0,
      lastStatus: latest?.status ?? 0,
      lastCheckedAt: latest?.at ?? null,
      lastConditions: latest?.conditions ?? [],
      history,
    };
  });
}

export function resetStatusMonitorForTests(): void {
  histories.clear();
}
