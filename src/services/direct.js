/* Client for the Direct Email server. The page never talks to an email provider or a database itself, so
   the server can change its storage (SQLite now, PostgreSQL/Supabase later) without changes here. */

/** status 0: the server could not be reached, so it is not known whether it handled the request. */
export class DirectError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function call(method, path, body) {
  let res, data;
  try {
    res = await fetch(`/api${path}`, { method, headers: { 'Content-Type': 'application/json' }, ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }) });
    data = await res.json();
  } catch { throw new DirectError(0, 'The Direct Email server is not running.'); }
  if (!res.ok) throw new DirectError(res.status, data?.error || 'The server refused this.');
  return data;
}
const c = id => `/campaigns/${encodeURIComponent(id)}`;

export const directApi = {
  session: () => call('GET', '/session'),
  signIn: (email, password) => call('POST', '/session', { email, password }),
  signOut: () => call('POST', '/session/end'),
  view: id => call('GET', c(id)),
  submit: (id, campaign) => call('PUT', c(id), campaign),
  approve: (id, input) => call('POST', `${c(id)}/approve`, input),
  send: (id, input) => call('POST', `${c(id)}/send`, input),
  stop: (id, run) => call('POST', `${c(id)}/runs/${encodeURIComponent(run)}/stop`),
  resume: (id, run) => call('POST', `${c(id)}/runs/${encodeURIComponent(run)}/resume`),
  check: (id, message) => call('POST', `${c(id)}/messages/${encodeURIComponent(message)}/check`),
  release: id => call('POST', `${c(id)}/release`),
  verify: (id, run) => call('POST', `${c(id)}/runs/${encodeURIComponent(run)}/verify`),
  connect: campaign => call('POST', '/google/connect', { campaign }),
  disconnect: () => call('POST', '/google/disconnect'),
  optOuts: () => call('GET', '/optouts'),
  addOptOuts: list => call('POST', '/optouts', { optOuts: list }),
  addDemo: emails => call('POST', '/demo-list', { emails }),
  clearDemo: () => call('POST', '/demo-list/clear'),
  removeOptOut: (email, simulated) => call('POST', '/optouts/remove', { email, simulated }),
};
