/* Puts the server together. google can be replaced by a local stand-in in tests. */
import { fileURLToPath } from 'node:url';
import { openSqlite } from './db/sqlite.js';
import { createFakeSender } from './senders/fake.js';
import { createGmailSender } from './senders/gmail.js';
import { createMailbox } from './google/mailbox.js';
import { createAuth } from './auth.js';
import { createService } from './service.js';
import { createWorker } from './worker.js';
import { createApp } from './app.js';

export async function startServer({ config, google, clock = () => new Date() }) {
  const repo = openSqlite(config.databaseFile);
  const mailbox = config.provider === 'gmail' ? createMailbox({ repo, config, clock, google }) : null;
  const sender = mailbox ? createGmailSender({ mailbox, repo, clock }) : createFakeSender();
  const worker = createWorker({ repo, sender, config, clock });
  const service = createService({ repo, sender, mailbox, config, clock });
  const app = createApp({ service, mailbox, auth: createAuth({ repo, config, clock }), distDir: fileURLToPath(new URL('../dist', import.meta.url)) });
  const server = await new Promise((ok, no) => { const s = app.listen(config.port, '127.0.0.1', e => (e ? no(e) : ok(s))); });
  worker.start();
  return {
    repo,
    async stop() { server.close(); server.closeAllConnections(); await worker.stop(); await repo.close(); },
  };
}
