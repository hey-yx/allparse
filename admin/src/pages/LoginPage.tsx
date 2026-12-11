import { track } from '../lib/track';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@umami/react-zen';
import 'altcha';
import 'altcha/i18n';
import 'altcha/altcha.css';
import type { AltchaWidgetElement } from 'altcha';
import { API_BASE, loginAdmin, readBackendState, type AdminMe, type BackendState } from '../lib/api';
import { IconEye, IconEyeOff, IconMoon, IconSun } from '../components/Icons';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'altcha-widget': React.DetailedHTMLProps<React.HTMLAttributes<AltchaWidgetElement>, AltchaWidgetElement> & {
        language?: string;
        theme?: string;
      };
    }
  }
}

const SUPPORTED_PLATFORMS = [
  '抖音',
  '快手',
  '小红书',
  'B站',
  '微博',
  'YouTube',
  'Instagram',
  'TikTok',
  'X',
];

export function LoginPage({
  onSuccess,
  theme,
  onToggleTheme,
}: {
  onSuccess: (session: AdminMe) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [altchaPayload, setAltchaPayload] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [shakeKey, setShakeKey] = useState(0);
  const [backend, setBackend] = useState<BackendState>({
    online: false,
    checking: true,
    latency: null,
    platformCount: null,
    version: null,
    status: '检测中',
    checkedAt: null,
  });
  const widgetRef = useRef<AltchaWidgetElement | null>(null);

  useEffect(() => {
    let active = true;
    void readBackendState().then((next) => {
      if (active) setBackend(next);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const el = widgetRef.current;
    if (!el) return;

    void el.configure({
      challenge: `${API_BASE}/admin/altcha`,
    });

    const onStateChange = (event: Event) => {
      const detail = (event as CustomEvent<{ state?: string; payload?: string }>).detail;
      if (detail?.state === 'verified' && detail.payload) {
        setAltchaPayload(detail.payload);
        setError('');
      } else {
        setAltchaPayload('');
      }
    };

    el.addEventListener('statechange', onStateChange);
    return () => el.removeEventListener('statechange', onStateChange);
  }, []);

  function triggerError(message: string) {
    setError(message);
    setShakeKey((k) => k + 1);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!username.trim() || !password) {
      triggerError('请填写账号和密码后再登录。');
      return;
    }
    if (!altchaPayload) {
      triggerError('请先点击下方人机验证框完成 PoW 校验。');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await loginAdmin({
        username: username.trim(),
        password,
        altchaPayload,
      });
      track('管理台登录', { 结果: '成功' });
      onSuccess(res);
    } catch (err) {
      track('管理台登录', { 结果: '失败' });
      triggerError(err instanceof Error ? err.message : '登录失败，请检查凭据后重试。');
      setAltchaPayload('');
      widgetRef.current?.reset();
    } finally {
      setLoading(false);
    }
  }

  const isDark = theme === 'dark';
  const versionLabel = `v${backend.version ?? __APP_VERSION__}`;

  return (
    <div className="login-shell">
      <div className="sheet login-sheet">
        <aside className="login-aside">
          <div className="login-aside__top">
            <div className="login-aside__brand">
              <span className="brand-mark" aria-hidden>
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5.2 3.2 1.8 8l3.4 4.8M10.8 3.2 14.2 8l-3.4 4.8M9 2.6 7 13.4" />
                </svg>
              </span>
              <span className="login-aside__name">ALLParse</span>
              <span className="login-aside__ver mono" title={versionLabel}>
                {versionLabel}
              </span>
            </div>

            <div className="login-aside__copy">
              <h1 className="login-aside__title">多平台媒体解析控制台</h1>
              <p className="login-aside__desc">
                解析任务队列、API 密钥签发、通道健康拨测与系统代理配置。
              </p>
            </div>
          </div>

          <div className="login-aside__anchor">
            <div className="login-platforms" aria-label="支持解析平台">
              <span className="login-platforms__label">支持通道</span>
              <p className="login-platforms__list">{SUPPORTED_PLATFORMS.join(' · ')}</p>
            </div>

            <div className="login-aside__meta">
              <div className="login-meta-row">
                <span className="muted">服务节点</span>
                <span className="login-meta-val">
                  <span
                    className={`dot ${backend.online ? 'dot--ok' : backend.checking ? '' : 'dot--bad'}`}
                    aria-hidden
                  />
                  <span>{backend.checking ? '检测中' : backend.online ? '在线' : '离线'}</span>
                  {backend.online && backend.latency !== null ? (
                    <span className="mono muted tabular-nums">{backend.latency}ms</span>
                  ) : null}
                </span>
              </div>
              <div className="login-meta-row">
                <span className="muted">平台适配器</span>
                <span className="mono tabular-nums">{backend.platformCount ?? '—'} 个已就绪</span>
              </div>
              <div className="login-meta-row">
                <span className="muted">安全校验</span>
                <span className="mono">ALTCHA PoW · HMAC</span>
              </div>
            </div>
          </div>
        </aside>

        <form className="login-main" onSubmit={(e) => void submit(e)} noValidate>
          <div className="login-main__head">
            <div>
              <h2 className="login-main__title">管理员登录</h2>
              <p className="login-main__sub">验证账号凭据与人机校验后进入</p>
            </div>
            <button
              type="button"
              className="rail-theme login-theme-btn"
              onClick={onToggleTheme}
              aria-label={isDark ? '切换到浅色' : '切换到深色'}
              title={isDark ? '切换到浅色' : '切换到深色'}
            >
              <span key={theme} className="icon-swap-item">
                {isDark ? <IconSun size={14} /> : <IconMoon size={14} />}
              </span>
            </button>
          </div>

          <div className="login-card__fields">
            <label className="field">
              <span className="field__label">账号</span>
              <input
                className="text-input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                aria-invalid={Boolean(error && !username.trim())}
                autoFocus
              />
            </label>

            <label className="field">
              <span className="field__label">密码</span>
              <div className="password-wrap">
                <input
                  className="text-input"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="输入管理台密码"
                  aria-invalid={Boolean(error && !password)}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  title={showPassword ? '隐藏密码' : '显示密码'}
                >
                  <span key={showPassword ? 'hide' : 'show'} className="icon-swap-item">
                    {showPassword ? <IconEyeOff size={14} /> : <IconEye size={14} />}
                  </span>
                </button>
              </div>
            </label>

            <div className="field">
              <span className="field__label">人机交互验证</span>
              <div className="altcha-wrap">
                <altcha-widget ref={widgetRef} language="zh-cn" theme={isDark ? 'dark' : 'light'} />
              </div>
            </div>

            {error && (
              <p key={shakeKey} className="field__error login-error-shake" role="alert" aria-live="polite">
                {error}
              </p>
            )}
          </div>

          <Button
            type="submit"
            disabled={loading || !altchaPayload}
            className="login-card__submit"
          >
            {loading ? '正在验证凭据…' : '登录管理台'}
          </Button>
        </form>
      </div>
    </div>
  );
}
