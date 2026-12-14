import express from 'express';
import path from 'path';
import dotenv from 'dotenv';
import { apiRouter } from './src/routes/api.ts';
import { adminRouter } from './src/routes/admin.ts';
import { authRouter } from './src/routes/auth.ts';
import { networkRestrictionMiddleware } from './src/lib/networkGuard.ts';
import { logPm2 } from './src/lib/logger.ts';

dotenv.config();

const PORT = Number(process.env['PORT']) || 3000;
const isProduction = process.env['NODE_ENV'] === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // Enforce configurable local network / VPN CIDR restrictions on API routes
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
    logPm2('INFO', 'SERVER', `SnapCarb server listening on http://0.0.0.0:${PORT}`, {
      mode: isProduction ? 'production' : 'development',
      pm2App: process.env['PM2_APP_NAME'] || 'snapcarb',
    });
  });
}

startServer().catch((err) => {
  console.error('[PM2][FATAL][SERVER] Failed to start server:', err);
  process.exit(1);
});
