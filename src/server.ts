import { mkdirSync } from 'node:fs';
import type { Server } from 'node:http';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { StockStorage } from './storage.ts';
import { buildAppContext, createHttpServer, type StockPulseAppContext } from './api/http_app.ts';
import { seedDemoCatalog } from './api/seed_demo.ts';

export interface StartServerOptions {
  dbPath?: string;
  port?: number;
  host?: string;
  seedDemo?: boolean;
  sweeperIntervalMs?: number;
}

export interface RunningStockPulseServer {
  server: Server;
  port: number;
  host: string;
  url: string;
  context: StockPulseAppContext;
  close: () => Promise<void>;
}

const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');

export async function startStockPulseServer(
  options: StartServerOptions = {},
): Promise<RunningStockPulseServer> {
  const dbPath = options.dbPath ?? process.env.STOCKPULSE_DB ?? join(import.meta.dirname, '..', 'data', 'stockpulse.sqlite');
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const storage = new StockStorage(dbPath);
  storage.runMigration(join(MIGRATIONS_DIR, '001_init.sql'));
  storage.runMigration(join(MIGRATIONS_DIR, '002_transfers_waves.sql'));

  const context = buildAppContext(storage);
  if (options.seedDemo ?? process.env.STOCKPULSE_SEED !== 'false') {
    seedDemoCatalog(context);
  }

  if ((options.sweeperIntervalMs ?? 0) > 0) {
    context.sweeper.start(options.sweeperIntervalMs);
  }

  const host = options.host ?? process.env.STOCKPULSE_HOST ?? '127.0.0.1';
  const requestedPort = options.port ?? Number(process.env.PORT ?? 4170);
  const server = createHttpServer(context);

  await new Promise<void>((resolveReady, rejectReady) => {
    server.once('error', rejectReady);
    server.listen(requestedPort, host, () => {
      server.removeListener('error', rejectReady);
      resolveReady();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  const url = `http://${host}:${actualPort}`;

  const close = async () => {
    context.sweeper.stop();
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    storage.close();
  };

  return { server, port: actualPort, host, url, context, close };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const sweeperMs = Number(process.env.STOCKPULSE_SWEEPER_MS ?? 60_000);
  const instance = await startStockPulseServer({ sweeperIntervalMs: sweeperMs });
  console.log(`[stockpulse] Multi-Warehouse OMS running at ${instance.url}`);

  const shutdown = async () => {
    await instance.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
