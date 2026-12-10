import { useEffect, useMemo, useState } from 'react';
import { Button } from '@umami/react-zen';
import { callApi, getSavedApiKey, type ProbeResult } from '../lib/api';
import { ENDPOINTS, type Endpoint } from '../lib/docs';
import { IconSearch } from '../components/Icons';
import { CopyButton } from '../components/ui';

function statusClass(status: number) {
  if (status >= 500) return 'is-error';
  if (status >= 400) return 'is-warn';
  return 'is-ok';
}

function Probe({ endpoint }: { endpoint: Endpoint }) {
  const [input, setInput] = useState('');
  const [result, setResult] = useState<ProbeResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setResult(null);
    setInput('');
  }, [endpoint.id]);

  async function run() {
    setLoading(true);
    setResult(null);
    const encoded = encodeURIComponent(input.trim());
    const savedKey = getSavedApiKey().trim();
    const authHeaders: Record<string, string> =
      endpoint.requiresKey && savedKey ? { authorization: `Bearer ${savedKey}` } : {};
    let path = endpoint.path;
    let init: RequestInit = { method: endpoint.method, headers: authHeaders };

    if (endpoint.probe.type === 'post') {
      init = {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders },
        body: JSON.stringify({ url: input.trim() }),
      };
    }
    if (endpoint.probe.type === 'get-query') {
      const queryName = endpoint.path === '/media' ? 'u' : 'url';
      path = `${endpoint.path}?${queryName}=${encoded}`;
    }

    const next = await callApi(path, init);
    setResult(next);
    setLoading(false);
  }

  const needsInput = endpoint.probe.type !== 'get';
  const inputLabel = endpoint.probe.inputLabel ?? '输入';
  const hint = endpoint.probe.note ?? (needsInput ? '留空会返回参数校验错误，可用于验证连通性。' : '');

  return (
    <div className="probe">
      <div className="probe__bar">
        {needsInput && (
          <label className="probe__field">
            <span className="probe__label">{inputLabel}</span>
            <input
              className="text-input"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={endpoint.probe.placeholder}
              spellCheck={false}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !loading) void run();
              }}
            />
          </label>
        )}
        <Button onClick={() => void run()} disabled={loading} className="probe__button">
          {loading ? '请求中' : '发送探测'}
        </Button>
      </div>
      {hint && <p className="probe__hint">{hint}</p>}

      {result && (
        <div className={`probe-result ${result.ok ? '' : 'probe-result--bad'}`}>
          <div className="probe-result__head">
            <span className={`resp-status ${statusClass(result.status)}`}>{result.status || 'ERR'}</span>
            <span className="probe-result__status-text">{result.statusText}</span>
            <span className="probe-result__meta mono">
              {result.ms}ms · {result.at}
            </span>
            <CopyButton value={result.body} label="复制" variant="ghost" />
          </div>
          <pre className="code-block code-block--compact">{result.body}</pre>
          <div className="probe-result__url mono">{result.url}</div>
        </div>
      )}
    </div>
  );
}

export function ApiPage() {
  const [selectedId, setSelectedId] = useState(ENDPOINTS[0].id);
  const [query, setQuery] = useState('');
  const selected = ENDPOINTS.find((endpoint) => endpoint.id === selectedId) ?? ENDPOINTS[0];

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return ENDPOINTS;
    return ENDPOINTS.filter((endpoint) =>
      `${endpoint.method} ${endpoint.path} ${endpoint.name} ${endpoint.description}`.toLowerCase().includes(needle),
    );
  }, [query]);

  return (
    <div className="page">
      <div className="sheet split-sheet split-sheet--api">
        <aside className="ep-pane" aria-label="端点目录">
          <div className="ep-search">
            <IconSearch size={14} className="ep-search__icon" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`搜索 ${ENDPOINTS.length} 个端点`}
              aria-label="搜索接口"
            />
          </div>

          <div className="ep-list">
            {filtered.map((endpoint) => (
              <button
                key={endpoint.id}
                type="button"
                className="ep-row"
                aria-current={selected.id === endpoint.id ? 'true' : undefined}
                onClick={() => setSelectedId(endpoint.id)}
              >
                <span className={`method ${endpoint.method === 'POST' ? 'method--post' : 'method--get'}`}>
                  {endpoint.method}
                </span>
                <span className="ep-row__text">
                  <span className="ep-row__path mono">{endpoint.path}</span>
                  <span className="ep-row__name">{endpoint.name}</span>
                </span>
              </button>
            ))}
            {filtered.length === 0 && <p className="ep-empty">没有匹配的端点</p>}
          </div>
        </aside>

        <section className="ep-detail" aria-label="接口详情">
          <div className="ep-detail__head">
            <div className="ep-detail__title">
              <span className={`method ${selected.method === 'POST' ? 'method--post' : 'method--get'}`}>
                {selected.method}
              </span>
              <h2 className="mono">{selected.path}</h2>
            </div>
            <span className="ep-auth mono">{selected.auth}</span>
          </div>
          <p className="ep-detail__desc">{selected.description}</p>

          <Probe endpoint={selected} />

          <div className="ep-section">
            <h3>请求参数</h3>
            {selected.params.length === 0 ? (
              <p className="muted">无需传入参数。</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>字段</th>
                    <th>类型</th>
                    <th>必填</th>
                    <th>说明</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.params.map((param) => (
                    <tr key={param.name}>
                      <td className="mono">{param.name}</td>
                      <td className="mono muted">{param.type}</td>
                      <td>{param.required ? '是' : '否'}</td>
                      <td>{param.desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="ep-section">
            <div className="ep-section__head">
              <h3>响应示例</h3>
              <CopyButton value={selected.response} label="复制" variant="ghost" />
            </div>
            <pre className="code-block">{selected.response}</pre>
          </div>

          {selected.errors.length > 0 && (
            <div className="ep-section">
              <h3>错误码</h3>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>状态</th>
                    <th>错误码</th>
                    <th>说明</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.errors.map((err) => (
                    <tr key={`${err.status}-${err.code}`}>
                      <td className="mono">{err.status}</td>
                      <td className="mono">{err.code}</td>
                      <td>{err.desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
