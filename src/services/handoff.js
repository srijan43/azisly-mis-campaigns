/* Hands the selected Candidates from the Candidates page to the Campaign Builder.
   Stores only Candidate ids (plus the filters, for display); the builder reads the
   Candidates themselves from the candidate store, so nothing is copied twice. */
export const HANDOFF_KEY = 'azislyCampaigns.pendingAudience.v1';

export function saveAudienceHandoff(storage, { candidateIds, filters }) {
  const value = { candidateIds: [...new Set(candidateIds)], filters, at: new Date().toISOString() };
  storage.setItem(HANDOFF_KEY, JSON.stringify(value));
  return value;
}

export function loadAudienceHandoff(storage) {
  try {
    const v = JSON.parse(storage.getItem(HANDOFF_KEY) || 'null');
    return v && Array.isArray(v.candidateIds) ? v : null;
  } catch { return null; }
}

export const clearAudienceHandoff = storage => storage.removeItem(HANDOFF_KEY);
