/* Starts the local Direct Email server: npm run server. It listens on this computer only. */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readConfig } from './config.js';
import { startServer } from './start.js';

const env = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(env)) process.loadEnvFile(env);
let running;
try {
  const config = readConfig();
  running = await startServer({ config });
  console.log(`Direct Email server on http://localhost:${config.port}\n${config.provider === 'fake' ? 'Fake sender: no email leaves this computer.'
    : `Gmail. ${config.demoRecipients.length ? `Demo list: campaigns reach only the ${config.demoRecipients.length} addresses on it.` : `Production sending is ${config.productionSending ? 'ON' : 'off: only the authorised test recipients can be emailed'}.`}`}`);
} catch (e) { console.error(`Direct Email could not start: ${e.message}`); process.exit(1); }
const stop = async () => { await running.stop(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
