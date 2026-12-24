/* App shell: hash routing between pages and wiring of services into views.
   Routes: #audience, #builder (campaign list), #builder/<campaign id>, #history.
   Business rules live in src/domain (pure, tested); data access lives in src/services. */
import { $, $$ } from './views/ui.js';
import { createLocalCandidateStore } from './services/candidates/local.js';
import { createLocalCampaignStore } from './services/campaigns/local.js';
import { createLocalOptOutStore } from './services/optouts/local.js';
import { mountAudience } from './views/audience.js';
import { mountBuilder } from './views/builder.js';

const PAGES = { audience: 'Audience', builder: 'Campaign builder', history: 'Campaign history' };
const store = createLocalCandidateStore(localStorage);
const campaigns = createLocalCampaignStore(localStorage);
const optouts = createLocalOptOutStore(localStorage);

function navigate(hash, replace = false) {
  if (replace) location.replace(`#${hash}`);
  else location.hash = hash;
}

const audience = mountAudience({ store, storage: localStorage, onCreateCampaign: () => navigate('builder') });
const builder = mountBuilder({ store, campaigns, optouts, storage: localStorage, navigate });

let current = null;
function route() {
  const [name, param] = location.hash.slice(1).split('/');
  const page = Object.hasOwn(PAGES, name) ? name : 'audience';
  if (current === 'builder' && page !== 'builder') builder.flush();
  current = page;
  $$('.page').forEach(s => { s.hidden = s.dataset.view !== page; });
  $$('[data-page]').forEach(a => a.toggleAttribute('aria-current', a.dataset.page === page));
  $('#pageTitle').textContent = PAGES[page];
  document.title = `${PAGES[page]} · Azisly MIS Campaigns`;
  if (page === 'builder') builder.render(param ? decodeURIComponent(param) : null);
  if (page === 'audience') audience.reload();
}

window.addEventListener('hashchange', route);
route();
