/* App shell: hash routing between pages and wiring of services into views.
   Routes: #candidates (#audience still works), #builder (campaign list), #builder/<campaign id>, #history, #history/<campaign id>.
   Business rules live in src/domain (pure, tested); data access lives in src/services. */
import { $, $$, toast } from './views/ui.js';
import { createLocalCandidateStore } from './services/candidates/local.js';
import { createLocalCampaignStore } from './services/campaigns/local.js';
import { createLocalOptOutStore } from './services/optouts/local.js';
import { createDemoList } from './services/demolist.js';
import { createFileStore } from './services/files.js';
import { createSignatureStore } from './services/signatures.js';
import { directApi } from './services/direct.js';
import { mountAudience } from './views/audience.js';
import { mountBuilder } from './views/builder.js';
import { mountHistory } from './views/history.js';

const PAGES = { audience: 'Candidates', builder: 'Campaign builder', history: 'Campaign management' };

let storage;
try { storage = window.localStorage; storage.getItem('test'); }
catch (err) {
  $('#noStorage').hidden = false;                        // blocked by browser settings: nothing here can work
  throw err;
}
const store = createLocalCandidateStore(storage);
const campaigns = createLocalCampaignStore(storage);
const optouts = createLocalOptOutStore(storage);
const demoList = createDemoList(storage);
const files = createFileStore();
const signatures = createSignatureStore(storage);

function navigate(hash, replace = false) {
  if (replace) location.replace(`#${hash}`);
  else location.hash = hash;
}

const audience = mountAudience({ store, storage, demoList, onCreateCampaign: () => navigate('builder') });
const builder = mountBuilder({ store, campaigns, optouts, storage, navigate, directApi, demoList, files, signatures });

/** Fills an empty workspace with the founder demonstration (docs/DEMO.md). */
async function loadDemo() {
  const demo = (await import('./data/demo.js')).demoWorkspace();
  await store.addMany(demo.candidates);
  await optouts.add([demo.optOut.email], demo.optOut.reason);
  for (const c of demo.campaigns) await campaigns.save(c);
}
const history = mountHistory({ campaigns, navigate, loadDemo });

let current = null;
function route() {
  const [name, param, tab] = location.hash.slice(1).split('/');
  const page = name !== 'candidates' && Object.hasOwn(PAGES, name) ? name : 'audience';
  if (current === 'builder' && page !== 'builder') builder.flush();
  current = page;
  $$('.page').forEach(s => { s.hidden = s.dataset.view !== page; });
  $$('[data-page]').forEach(a => a.toggleAttribute('aria-current', a.dataset.page === page));
  const nav = $('.side nav');                            // on phones the menu scrolls sideways
  nav.scrollLeft = $('[aria-current]', nav).offsetLeft - nav.offsetLeft;
  $('#pageTitle').textContent = PAGES[page];
  document.title = `${PAGES[page]} · Azisly MIS Campaigns`;
  if (page === 'builder') builder.render(param ? decodeURIComponent(param) : null, tab);
  if (page === 'audience') audience.reload();
  if (page === 'history') history.render(param ? decodeURIComponent(param) : null);
}

// Another tab saved something: show it, so an old copy here never overwrites it.
window.addEventListener('storage', async e => {
  if (e.key && !e.key.startsWith('azislyCampaigns.')) return;
  if (current === 'builder') await builder.sync();
  else route();
});
window.addEventListener('unhandledrejection', e => toast(e.reason?.message || 'Something went wrong. Please try again.', 'err'));
window.addEventListener('hashchange', route);
route();
