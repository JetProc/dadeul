// Entry point for the hello container (spec 025). Never logs emails or client addresses.
import { createServer } from 'node:http';
import { createHandler, openStore, readConfig } from './app.mjs';

const config = readConfig(process.env);
const store = openStore(config.dbPath);
const log = (msg) => console.log(`[hello] ${msg}`);

function purge() {
  try {
    const removed = store.purgeExpired(Date.now());
    if (removed > 0) log(`expired signups removed: ${removed}`);
  } catch (err) {
    log(`purge failed: ${err?.code ?? err?.name ?? 'error'}`);
  }
}
purge();
setInterval(purge, 60 * 60_000).unref();

const port = Number(process.env.PORT ?? 3100);
const server = createServer(createHandler({ config, store, log }));
server.requestTimeout = 10_000;
server.headersTimeout = 10_000;
server.listen(port, () => log(`listening on ${port}, signup ${config.open ? 'open' : 'closed'}`));

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () =>
    server.close(() => {
      store.close();
      process.exit(0);
    }),
  );
}
