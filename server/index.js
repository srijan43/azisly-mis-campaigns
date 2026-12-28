/* Starts the local Direct Email server: npm run server. It listens on this computer only. */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readConfig } from './config.js';
import { openSqlite } from './db/sqlite.js';
import { createFakeSender } from './senders/fake.js';
import { createAuth } from './auth.js';
import { createService } from './service.js';
import { createWorker } from './worker.js';
import { createApp } from './app.js';

const root = f => fileURLToPath(new URL(`../${f}`, import.meta.url));
if (existsSync(root('.env'))) process.loadEnvFile(root('.env'));

const config = readConfig();
const repo = openSqlite(config.databaseFile);
const sender = createFakeSender();                       // the only sender in Phase 1
const clock = () => new Date();
const worker = createWorker({ repo, sender, config, clock });
const app = createApp({ service: createService({ repo, sender, config, clock }), auth: createAuth({ repo, config, clock }), distDir: root('dist') });

const server = app.listen(config.port, '127.0.0.1', err => {
  if (err) { console.error(`Could not start on port ${config.port}: ${err.message}`); process.exit(1); }
  worker.start();
  console.log(`Direct Email server on http://localhost:${config.port}\nFake sender: no email leaves this computer. Production sending is off.`);
});
async function stop() {
  server.close();
  server.closeAllConnections();
  await worker.stop();
  await repo.close();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
