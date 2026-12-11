import { Elysia, t } from 'elysia';
import { ok } from '@/core/envelope';
import {
  createAltchaChallenge,
  extractAdminToken,
  isAdminAuthRequired,
  loginAdmin,
  revokeAdminToken,
  verifyAdminToken,
} from '@/services/admin-auth';
import { apiKeyStore } from '@/services/api-keys';
import { historyStore, type RangeKey } from '@/infra/history';
import { getStatusSnapshot, runStatusProbeCycle } from '@/infra/status-monitor';
import { settingsStore } from '@/infra/settings';
import { clientIp } from '@/services/limiter';

function requireAdmin(request: Request) {
  if (!isAdminAuthRequired()) return { username: 'admin', expiresAt: Date.now() + 86400_000 };
  return verifyAdminToken(extractAdminToken(request));
}

export const adminRoutes = new Elysia({ prefix: '/admin' })
  .get('/altcha', () => createAltchaChallenge())
  .post(
    '/login',
    async ({ body, request, server }) => {
      const ip = clientIp(request.headers, request, server);
      return ok(await loginAdmin(body, ip));
    },
    {
      body: t.Object({
        username: t.String({ minLength: 1 }),
        password: t.String({ minLength: 1 }),
        altchaPayload: t.String({ minLength: 1 }),
      }),
    },
  )
  .post('/logout', ({ request }) => {
    revokeAdminToken(extractAdminToken(request));
    return ok({ loggedOut: true });
  })
  .get('/me', ({ request }) => ok(requireAdmin(request)))
  .get('/keys', ({ request }) => {
    requireAdmin(request);
    return ok(apiKeyStore.list());
  })
  .post(
    '/keys',
    ({ body, request }) => {
      requireAdmin(request);
      const created = apiKeyStore.create(body.name, body.scopes);
      return ok(created);
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1 }),
        scopes: t.Array(t.String(), { minItems: 1 }),
      }),
    },
  )
  .post('/keys/:id/revoke', ({ params, request }) => {
    requireAdmin(request);
    return ok(apiKeyStore.revoke(params.id));
  })
  .get('/tasks', ({ query, request }) => {
    requireAdmin(request);
    const rawLimit = Number(query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
    return ok(historyStore.listTasks(limit));
  })
  .get('/metrics', ({ query, request }) => {
    requireAdmin(request);
    const raw = query.range;
    const range: RangeKey = raw === '7d' || raw === '30d' ? raw : '24h';
    return ok(historyStore.buildMetrics(range));
  })
  .get('/status', async ({ request }) => {
    requireAdmin(request);
    const current = getStatusSnapshot();
    if (current.every((item) => item.lastCheckedAt === null)) {
      return ok(await runStatusProbeCycle());
    }
    return ok(current);
  })
  .post('/status/probe', async ({ request }) => {
    requireAdmin(request);
    return ok(await runStatusProbeCycle());
  })
  .get('/settings', ({ request }) => {
    requireAdmin(request);
    return ok(settingsStore.snapshot());
  })
  .put(
    '/settings',
    ({ body, request }) => {
      requireAdmin(request);
      return ok(settingsStore.update(body));
    },
    {
      body: t.Object({
        httpsProxy: t.Optional(t.String()),
        proxyYoutube: t.Optional(t.String()),
        proxyInstagram: t.Optional(t.String()),
        proxyTiktok: t.Optional(t.String()),
        proxyTwitter: t.Optional(t.String()),
        mediaProxyEnabled: t.Optional(t.Boolean()),
        mediaProxyConcurrency: t.Optional(t.Number()),
        proxySecret: t.Optional(t.String()),
        requireApiKey: t.Optional(t.Boolean()),
        browserFallback: t.Optional(t.Boolean()),
        igGraphqlDocId: t.Optional(t.String()),
        douyinUifid: t.Optional(t.String()),
        douyinTtwid: t.Optional(t.String()),
      }),
    },
  );
