/* Adds an admin for the local server, or gives an existing one a new password:
     npm run admin:add -- name@example.com
   The password is made up here and shown once; only its hash is stored. */
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readConfig } from './config.js';
import { openSqlite } from './db/sqlite.js';
import { hashPassword } from './auth.js';
import { isMailId, normEmail } from '../src/domain/mergo.js';

const env = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(env)) process.loadEnvFile(env);
const email = normEmail(process.argv[2]);
if (!isMailId(email)) { console.error('Usage: npm run admin:add -- name@example.com'); process.exit(1); }

const repo = openSqlite(readConfig().databaseFile);
const password = randomBytes(12).toString('base64url'), hash = await hashPassword(password);
const known = await repo.userByEmail(email);
if (known) await repo.setPassword(email, hash);
else await repo.addUser({ email, password: hash, isAdmin: true, at: new Date().toISOString() });
await repo.close();
console.log(`${known ? 'New password for' : 'Admin added:'} ${email}\nPassword (shown once): ${password}`);
