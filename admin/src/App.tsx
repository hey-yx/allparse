import { useCallback, useEffect, useState } from 'react';
import { ApiPage } from './pages/ApiPage';
import { KeysPage } from './pages/KeysPage';
import { LoginPage } from './pages/LoginPage';
import { MetricsPage } from './pages/MetricsPage';
import { OverviewPage } from './pages/OverviewPage';
import { SettingsPage } from './pages/SettingsPage';
import { StatusPage } from './pages/StatusPage';
import { TestBenchPage } from './pages/TestBenchPage';
import {
  fetchAdminMe,
  getAdminUsername,
  logoutAdmin,
  readBackendState,
  setUnauthorizedHandler,
  type BackendState,
} from './lib/api';
import {
  IconActivity,
  IconChart,
  IconCode,
  IconInbox,
  IconKey,
  IconLogout,
  IconMoon,
  IconRefresh,
  IconSettings,
  IconSun,
  IconTerminal,
} from './components/Icons';

type PageKey = 'overview' | 'metrics' | 'status' | 'api' | 'keys' | 'bench' | 'settings';

const PAGES: Array<{
  key: PageKey;
  label: string;
  shortLabel: string;
  Icon: typeof IconInbox;
}> = [
  { key: 'overview', label: '解析工作台', shortLabel: '工作台', Icon: IconInbox },
  { key: 'metrics', label: '运行指标', shortLabel: '指标', Icon: IconChart },
  { key: 'status', label: '服务状态', shortLabel: '状态', Icon: IconActivity },
  { key: 'api', label: '接口文档', shortLabel: '接口', Icon: IconCode },
  { key: 'keys', label: 'API 密钥', shortLabel: '密钥', Icon: IconKey },
  { key: 'bench', label: '测试台', shortLabel: '测试', Icon: IconTerminal },
  { key: 'settings', label: '系统设置', shortLabel: '设置', Icon: IconSettings },
];

function readHash(): PageKey {
  const hashVal = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  if (PAGES.some((page) => page.key === hashVal)) return hashVal as PageKey;
  const pathVal = window.location.pathname.replace(/^\/+/, '').split('/')[0];
  return PAGES.some((page) => page.key === pathVal) ? (pathVal as PageKey) : 'overview';
}

function readTheme(): 'light' | 'dark' {
  const stored = localStorage.getItem('allparse.theme');
  if (stored === 'light' || stored === 'dark') return stored;
  return 'light';
}

function BrandMark() {
  return (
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
  );
}

export default function App() {
  const [page, setPage] = useState<PageKey>(readHash);
  const [theme, setTheme] = useState<'light' | 'dark'>(readTheme);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [adminUser, setAdminUser] = useState<string>(getAdminUsername);
  const [backend, setBackend] = useState<BackendState>({
    online: false,
    checking: true,
    latency: null,
    platformCount: null,
    status: '检测中',
    checkedAt: null,
  });

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthed(false);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    if (authed !== null) return;
    let active = true;
    fetchAdminMe()
      .then((me) => {
        if (!active) return;
        setAdminUser(me.username);
        setAuthed(true);
      })
      .catch(() => {
        if (!active) return;
        setAuthed(false);
      });
    return () => {
      active = false;
    };
  }, [authed]);

  useEffect(() => {
    const onHash = () => setPage(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('allparse.theme', theme);
  }, [theme]);

  const refreshBackend = useCallback(async () => {
    setBackend((current) => ({ ...current, checking: true }));
    const next = await readBackendState();
    setBackend(next);
  }, []);

  useEffect(() => {
    void refreshBackend();
    const timer = window.setInterval(() => void refreshBackend(), 30000);
    return () => window.clearInterval(timer);
  }, [refreshBackend]);

  function navigate(next: PageKey) {
    window.location.hash = `#/${next}`;
    setPage(next);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  async function handleLogout() {
    await logoutAdmin();
    setAuthed(false);
  }

  if (authed === null) {
    return (
      <div className="login-shell">
        <div className="muted" style={{ fontSize: 13 }}>验证会话中…</div>
      </div>
    );
  }

  if (!authed) {
    return (
      <LoginPage
        theme={theme}
        onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        onSuccess={(username) => {
          setAdminUser(username);
          setAuthed(true);
          void refreshBackend();
        }}
      />
    );
  }

  return (
    <div className="shell">
      <aside className="rail">
        <button className="rail__brand" onClick={() => navigate('overview')} aria-label="回到解析工作台">
          <BrandMark />
          <span className="rail__name">ALLParse</span>
          <span className="rail__ver mono" title={`v${__APP_VERSION__}`}>{__APP_SHORT_VERSION__}</span>
        </button>

        <nav className="rail__nav" aria-label="主导航">
          {PAGES.map((item) => {
            const Icon = item.Icon;
            return (
              <button
                key={item.key}
                className="rail__item"
                aria-current={page === item.key ? 'page' : undefined}
                onClick={() => navigate(item.key)}
              >
                <Icon size={16} className="rail__icon" />
                <span className="rail__label-main">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="rail__foot">
          <button
            className={`rail-status ${backend.online ? 'is-online' : backend.checking ? 'is-checking' : 'is-offline'}`}
            onClick={() => void refreshBackend()}
            title={backend.online ? `GET /health ${backend.latency ?? 0}ms · 点击重新检测` : '后端不可达 · 点击重新检测'}
          >
            <span className={`dot ${backend.online ? 'dot--ok' : backend.checking ? '' : 'dot--bad'}`} aria-hidden />
            <span className="rail-status__text">
              <span className="rail-status__label">
                {backend.checking && !backend.checkedAt
                  ? '检测中'
                  : backend.online
                    ? '后端在线'
                    : '后端离线'}
              </span>
              <span className="rail-status__meta mono">
                {backend.online ? `${backend.latency ?? 0}ms` : ':7777'}
              </span>
            </span>
            <IconRefresh size={12} className="rail-status__icon" />
          </button>

          <button
            className="rail-theme"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={theme === 'dark' ? '切换到浅色' : '切换到深色'}
            title={theme === 'dark' ? '切换到浅色' : '切换到深色'}
          >
            {theme === 'dark' ? <IconSun size={14} /> : <IconMoon size={14} />}
          </button>

          <button
            className="rail-theme"
            onClick={() => void handleLogout()}
            aria-label={`退出登录 (${adminUser})`}
            title={`退出登录 (${adminUser})`}
          >
            <IconLogout size={14} />
          </button>
        </div>
      </aside>

      <div className="stage">
        <header className="mobile-head">
          <button className="mobile-brand" onClick={() => navigate('overview')} aria-label="回到解析工作台">
            <BrandMark />
            <span className="rail__name">ALLParse</span>
          </button>
          <div className="mobile-head__right">
            <button
              className={`mobile-status ${backend.online ? 'is-online' : backend.checking ? 'is-checking' : 'is-offline'}`}
              onClick={() => void refreshBackend()}
              aria-label={backend.online ? `后端在线 ${backend.latency ?? 0} 毫秒` : '后端未连接，点击重试'}
            >
              <span className={`dot ${backend.online ? 'dot--ok' : backend.checking ? '' : 'dot--bad'}`} aria-hidden />
              <span className="mono">{backend.online ? `${backend.latency ?? 0}ms` : '离线'}</span>
            </button>
            <button
              className="rail-theme"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label={theme === 'dark' ? '切换到浅色' : '切换到深色'}
            >
              {theme === 'dark' ? <IconSun size={14} /> : <IconMoon size={14} />}
            </button>
          </div>
        </header>

        <main className="stage__body">
          {page === 'overview' && <OverviewPage onRefresh={() => void refreshBackend()} />}
          {page === 'metrics' && <MetricsPage />}
          {page === 'status' && <StatusPage />}
          {page === 'api' && <ApiPage />}
          {page === 'keys' && <KeysPage />}
          {page === 'bench' && <TestBenchPage />}
        {page === 'settings' && <SettingsPage />}
        </main>
      </div>

      <nav className="mobile-tabs" aria-label="移动端导航">
        {PAGES.map((item) => {
          const Icon = item.Icon;
          return (
            <button
              key={item.key}
              className="mobile-tabs__item"
              aria-current={page === item.key ? 'page' : undefined}
              onClick={() => navigate(item.key)}
            >
              <Icon size={16} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
