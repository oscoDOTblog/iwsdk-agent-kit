import { createServer } from 'node:net';

/** True when nothing listens on `port` (checked by briefly listening on all interfaces). */
export const portFree = port => new Promise(done => {
  const server = createServer().once('error', () => done(false))
    .once('listening', () => server.close(() => done(true))).listen(port, '0.0.0.0');
});

/** The first free port at or after `from` that is not in `taken`. */
export async function freePort(from, taken = new Set()) {
  for (let port = from; port < from + 200; port++) if (!taken.has(port) && await portFree(port)) return port;
  throw new Error(`No free port in ${from}..${from + 199}`);
}

/**
 * The env var the project's Vite config reads for server.port, from iwsdk-agent-kit.config.json. Workers and runtime
 * shards can only get their own dev server when this is set; IWSDK's server.port is strict and never moves on its own.
 */
export const portEnvFrom = config => config?.verification?.portEnv ?? config?.verification?.smokeShards?.portEnv ?? null;
