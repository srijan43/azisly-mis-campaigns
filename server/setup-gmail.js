/* Prepares .env for Gmail without showing any secret:
     npm run gmail:setup                                     makes the token key and lists what is missing
     npm run gmail:setup -- "C:\path\client_secret_….json"   also copies the client id and secret from Google's file */
import { existsSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { readConfig } from './config.js';

const root = f => fileURLToPath(new URL(`../${f}`, import.meta.url)), file = process.env.DIRECT_ENV_FILE || root('.env');
if (!existsSync(file)) copyFileSync(root('.env.example'), file);
let text = readFileSync(file, 'utf8');
function set(key, value) {
  const rx = new RegExp(`^${key}=.*$`, 'm');
  text = rx.test(text) ? text.replace(rx, () => `${key}=${value}`) : `${text.trimEnd()}\n${key}=${value}\n`;
}
const fail = m => { console.error(m); process.exit(1); };

const json = process.argv[2];
if (json) {
  let web;
  try { web = JSON.parse(readFileSync(json, 'utf8')).web; } catch { fail('That file could not be read as JSON.'); }
  if (!web) fail('This is not a "Web application" client. Create one of that type in Google Cloud.');
  if (![web.client_id, web.client_secret].every(v => /^[\w.-]+$/.test(v || ''))) fail('The file has no usable client id and secret.');
  set('GOOGLE_CLIENT_ID', web.client_id); set('GOOGLE_CLIENT_SECRET', web.client_secret);
  const { redirectUri } = readConfig({ ...parseEnv(text), DIRECT_PROVIDER: 'gmail', DIRECT_TEST_RECIPIENTS: '' }).google;
  console.log('✔ Client id and secret copied into .env. You can delete the downloaded file.');
  if (!(web.redirect_uris || []).includes(redirectUri)) console.log(`! Add this exact redirect URI to the client in Google Cloud: ${redirectUri}`);
}
if (!parseEnv(text).DIRECT_TOKEN_KEY) { set('DIRECT_TOKEN_KEY', randomBytes(32).toString('base64url')); console.log('✔ Token key made and saved in .env.'); }
writeFileSync(file, text);

const env = parseEnv(text), empty = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_WORKSPACE_DOMAIN', 'DIRECT_TEST_RECIPIENTS'].filter(k => !env[k]);
console.log(empty.length ? `Still empty in .env: ${empty.join(', ')}` : '✔ All Gmail settings are filled in.');
try { readConfig(env); } catch (e) { fail(`! ${e.message}`); }
console.log('Restart the server after changing .env.');
