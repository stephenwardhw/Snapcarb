import express from 'express';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { apiRouter } from './src/routes/api.ts';
import { adminRouter } from './src/routes/admin.ts';
import { authRouter } from './src/routes/auth.ts';
import {
  extractClientIp,
  getProxyDebugMeta,
  isAdminPath,
  networkRestrictionMiddleware,
  parseTrustProxySetting,
} from './src/lib/networkGuard.ts';
import { logPm2 } from './src/lib/logger.ts';

const envPath = path.resolve(process.cwd(), '.env');
dotenv.config({ path: envPath, override: fs.existsSync(envPath) });

const pkgPath = path.resolve(process.cwd(), 'package.json');
const appVersion = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return pkg.version || '1.0.0';
  } catch {
    return '1.0.0';
  }
})();

const PORT = Number(process.env['PORT']) || 3000;
const isProduction = process.env['NODE_ENV'] === 'production';

const SENSITIVE_QUERY_KEYS = new Set(['token', 'code', 'password', 'reset', 'secret', 'key']);

function sanitizeUrlForLog(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, '[REDACTED]');
      }
    }
    return parsed.pathname + parsed.search;
  } catch {
    return rawUrl.split('?')[0] || '/';
  }
}

function shouldLogRequestUrl(pathname: string): boolean {
  if (isAdminPath(pathname)) return true;
  if (pathname.startsWith('/api/')) return pathname !== '/api/health';
  if (
    pathname.startsWith('/@') ||
    pathname.startsWith('/node_modules/') ||
    pathname.startsWith('/src/') ||
    pathname.startsWith('/assets/')
  ) {
    return false;
  }
  return !/\.(?:js|mjs|cjs|css|map|png|jpg|jpeg|webp|gif|svg|ico|woff2?|ttf|json|webmanifest)$/i.test(
    pathname
  );
}

async function startServer() {
  const app = express();
  const trustProxy = parseTrustProxySetting(process.env['TRUST_PROXY']);
  app.set('trust proxy', trustProxy);
  app.use('/api/quick-items/parse-label', express.json({ limit: '8mb' }));
  app.use('/api/ingredients/parse-label', express.json({ limit: '8mb' }));
  app.use('/api/meals', express.json({ limit: '5mb' }));
  app.use('/api/recipes', express.json({ limit: '5mb' }));
  app.use(express.json({ limit: '1mb' }));

  // Log requested URLs (app pages, /admin, and /api/*) with proxy headers to PM2 stdout/stderr
  app.use((req, res, next) => {
    if (!shouldLogRequestUrl(req.path)) {
      next();
      return;
    }
    const startedAt = Date.now();
    const clientIp = extractClientIp(req);
    const proxyMeta = getProxyDebugMeta(req);
    const loggedUrl = sanitizeUrlForLog(req.originalUrl || req.url);
    const scope = isAdminPath(req.path) ? 'admin' : req.path.startsWith('/api/') ? 'api' : 'page';
    res.on('finish', () => {
      const durationMs = Date.now() - startedAt;
      const level = res.statusCode === 403 ? 'SECURITY' : res.statusCode >= 500 ? 'WARN' : 'INFO';
      logPm2(level, 'HTTP', `${req.method} ${loggedUrl} -> ${res.statusCode} (${durationMs}ms)`, {
        ip: clientIp,
        scope,
        status: res.statusCode,
        ...(scope === 'admin' || proxyMeta.xff ? proxyMeta : {}),
      });
    });
    next();
  });

  // Enforce configurable local network / VPN CIDR restrictions on /admin and API routes
  app.use(networkRestrictionMiddleware);

  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', apiRouter);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  if (isProduction) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    // HMR is disabled in AI Studio; neutralize the WebSocket connect call and
    // SendBeforeConnectError throws in /@vite/client while preserving
    // updateStyle/createHotContext exports.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          return next();
        }
        const sanitizedCode = result.code
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;',
          )
          .replace(
            'else throw new SendBeforeConnectError("invoke was called before connect");',
            'else return;',
          )
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '// HMR WebSocket disabled in AI Studio middleware mode',
          )
          .replace(
            'setupForwardConsoleHandler(transport, forwardConsole);',
            '// Console forwarding over HMR WebSocket disabled',
          );
        res.status(200).type('application/javascript').send(sanitizedCode);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    logPm2('INFO', 'SERVER', `SnapCarb v${appVersion} listening on http://0.0.0.0:${PORT}`, {
      version: appVersion,
      mode: isProduction ? 'production' : 'development',
      pm2App: process.env['PM2_APP_NAME'] || 'snapcarb',
      trustProxy,
    });
  });
}

startServer().catch((err) => {
  console.error('[PM2][FATAL][SERVER] Failed to start server:', err);
  process.exit(1);
});
