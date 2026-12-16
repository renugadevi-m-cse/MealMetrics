import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { createNodeApiRouter } from './server/routes.ts';

function resolvePort(): number {
  const portArgIdx = process.argv.findIndex((arg) => arg === '--port');
  if (portArgIdx !== -1 && process.argv[portArgIdx + 1]) {
    const parsed = Number(process.argv[portArgIdx + 1]);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  const eqArg = process.argv.find((arg) => arg.startsWith('--port='));
  if (eqArg) {
    const parsed = Number(eqArg.split('=')[1]);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return Number(process.env.PORT || 3000);
}

const PORT = resolvePort();
const FLASK_PORT = Number(process.env.FLASK_PORT || 5001);
const FLASK_URL = `http://127.0.0.1:${FLASK_PORT}`;
const ROOT_DIR = process.cwd();
const PID_FILE = path.join(ROOT_DIR, `.flask_backend_${FLASK_PORT}.pid`);

let flaskProcess: ChildProcess | null = null;
let flaskError: Error | null = null;

function runCommandAsync(
  command: string,
  args: string[],
  stdio: 'inherit' | 'ignore' = 'inherit'
): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: ROOT_DIR, stdio });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

async function hasPythonDeps(pythonBin: string): Promise<boolean> {
  try {
    const code = await runCommandAsync(
      pythonBin,
      ['-c', 'import flask, pandas, numpy, sklearn, reportlab'],
      'ignore'
    );
    return code === 0;
  } catch {
    return false;
  }
}

async function resolveExistingPythonExecutable(): Promise<string | null> {
  if (process.env.MEALMETRICS_RUNTIME === 'node') {
    return null;
  }
  const venvPython = path.join(ROOT_DIR, '.venv', 'bin', 'python');
  if (fs.existsSync(venvPython) && (await hasPythonDeps(venvPython))) {
    return venvPython;
  }
  if (await hasPythonDeps('python3')) {
    return 'python3';
  }
  return null;
}

function stopPreviousFlaskIfTracked(): void {
  if (fs.existsSync(PID_FILE)) {
    try {
      const oldPid = Number(fs.readFileSync(PID_FILE, 'utf-8').trim());
      if (oldPid && !Number.isNaN(oldPid)) {
        const cmdlinePath = `/proc/${oldPid}/cmdline`;
        const isBackendApp =
          fs.existsSync(cmdlinePath) &&
          fs.readFileSync(cmdlinePath, 'utf-8').includes('backend.app');
        if (isBackendApp) {
          process.kill(oldPid, 'SIGTERM');
        }
      }
    } catch {
      // Ignore if process already exited
    }
    try {
      fs.unlinkSync(PID_FILE);
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function waitForFlaskHealth(timeoutMs = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (flaskError) throw flaskError;
    try {
      const res = await fetch(`${FLASK_URL}/api/health`);
      if (res.ok) return;
    } catch {
      // Retry until ready
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Flask backend failed to respond at ${FLASK_URL}/api/health within ${timeoutMs}ms`);
}

async function tryStartFlaskBackend(pythonBin: string): Promise<boolean> {
  stopPreviousFlaskIfTracked();
  flaskError = null;
  try {
    flaskProcess = spawn(pythonBin, ['-m', 'backend.app'], {
      cwd: ROOT_DIR,
      env: {
        ...process.env,
        FLASK_PORT: String(FLASK_PORT),
        PYTHONUNBUFFERED: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    if (flaskProcess.pid) {
      fs.writeFileSync(PID_FILE, String(flaskProcess.pid), 'utf-8');
    }

    flaskProcess.stdout?.on('data', (chunk) => {
      process.stdout.write(`[flask] ${chunk}`);
    });
    flaskProcess.stderr?.on('data', (chunk) => {
      process.stderr.write(`[flask] ${chunk}`);
    });

    flaskProcess.on('error', (err) => {
      flaskError = err;
    });
    flaskProcess.on('exit', (code) => {
      if (code !== null && code !== 0) {
        flaskError = new Error(`[flask] exited with code ${code}`);
      }
    });

    await waitForFlaskHealth();
    return true;
  } catch (err) {
    console.warn('[server] Python Flask unavailable, activating embedded Node.js SQLite API:', (err as Error).message);
    cleanup();
    return false;
  }
}

function cleanup(): void {
  if (flaskProcess && !flaskProcess.killed) {
    flaskProcess.kill('SIGTERM');
    flaskProcess = null;
  }
  if (fs.existsSync(PID_FILE)) {
    try {
      fs.unlinkSync(PID_FILE);
    } catch {
      // Ignore
    }
  }
}

process.on('SIGTERM', () => {
  cleanup();
  process.exit(0);
});
process.on('SIGINT', () => {
  cleanup();
  process.exit(0);
});

async function bootstrap(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);

  const distDir = path.join(ROOT_DIR, 'dist');
  const hasBuiltDist = fs.existsSync(path.join(distDir, 'index.html'));
  const isExplicitDev =
    process.env.npm_lifecycle_event === 'dev' ||
    process.argv.includes('--port') ||
    (process.env.NODE_ENV === 'development' && process.env.npm_lifecycle_event !== 'start');
  const useStaticProd = hasBuiltDist && !isExplicitDev;

  let apiMode: 'pending' | 'flask' | 'node' = 'pending';
  let nodeApiRouter: Router | null = null;

  const proxyMiddleware = createProxyMiddleware({
    target: FLASK_URL,
    changeOrigin: true,
    xfwd: true,
    on: {
      proxyReq(proxyReq, req) {
        const expressReq = req as Request;
        const forwardedHost =
          (expressReq.headers['x-forwarded-host'] as string | undefined) ||
          expressReq.headers.host;
        if (forwardedHost) {
          proxyReq.setHeader('X-Forwarded-Host', forwardedHost);
        }
        const forwardedProto =
          (expressReq.headers['x-forwarded-proto'] as string | undefined) ||
          expressReq.protocol;
        if (forwardedProto) {
          proxyReq.setHeader('X-Forwarded-Proto', forwardedProto);
        }
      },
    },
  });

  const backendInitPromise = (async () => {
    const existingPython = await resolveExistingPythonExecutable();
    if (existingPython && (await tryStartFlaskBackend(existingPython))) {
      apiMode = 'flask';
      return;
    }
    nodeApiRouter = createNodeApiRouter();
    apiMode = 'node';
  })();

  app.use('/api', async (req: Request, res: Response, next: NextFunction) => {
    await backendInitPromise;
    if (apiMode === 'flask') {
      req.url = req.originalUrl;
      return proxyMiddleware(req, res, next);
    }
    if (nodeApiRouter) {
      return nodeApiRouter(req, res, next);
    }
    res.status(503).json({ error: 'API backend unavailable.' });
  });

  if (!useStaticProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `MealMetrics (Smart Canteen Food Waste Planner) listening on http://0.0.0.0:${PORT} (${useStaticProd ? 'production' : 'development'})`
    );
  });

  await backendInitPromise;
  console.log(`[server] API backend active: ${apiMode}`);
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  cleanup();
  process.exit(1);
});
