import fs from 'node:fs';
import path from 'node:path';
import { resolveMapsRequest } from './server/expandMapsUrl';
import express, { type Request, type Response } from 'express';

function parseServerCliOptions(): { port: number; host: string } {
  const args = process.argv.slice(2);
  let port = Number(process.env.PORT) || 3000;
  let host = '0.0.0.0';

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        port = parsed;
      }
      i += 1;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isFinite(parsed) && parsed > 0) {
        port = parsed;
      }
    } else if (arg === '--host' && args[i + 1]) {
      host = args[i + 1];
      i += 1;
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length);
    }
  }

  return { port, host };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.post('/api/expand-maps-url', async (req: Request, res: Response) => {
    const body = req.body as { url?: unknown } | undefined;
    const result = await resolveMapsRequest(body?.url);
    res.status(result.status).json(await result.json());
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexPath = path.join(distDir, 'index.html');
    const loginConfirmPath = path.join(distDir, 'login-confirm.html');

    app.use(express.static(distDir));
    app.use((req: Request, res: Response, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      if (req.path === '/login-confirm.html' && fs.existsSync(loginConfirmPath)) {
        res.sendFile(loginConfirmPath);
        return;
      }
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
        return;
      }
      res.status(404).send('Not Found');
    });
  }

  const { port, host } = parseServerCliOptions();
  app.listen(port, host, () => {
    console.log(`Server listening on http://${host}:${port}`);
  });
}

void startServer();
