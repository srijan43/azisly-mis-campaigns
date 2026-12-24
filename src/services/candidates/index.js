/* Candidate source: the one place the app gets Candidate records from.

   Every source has the same shape, so the UI never knows where data comes from:
     listAll(): Promise<Candidate[]>   every Candidate the admin may target

   Today: the fictional fixture (Phase 1), and imported cleaned MIS Excel files (Phase 2).
   Later: a Supabase source that reads public.candidates with the admin's session
   (see docs/ARCHITECTURE.md, "Future Supabase integration"). */
import { FICTIONAL_CANDIDATES } from '../../data/fictional-candidates.js';

export function createFixtureSource(records = FICTIONAL_CANDIDATES) {
  return {
    kind: 'fixture',
    label: 'Fictional demo data',
    async listAll() { return records.map(r => ({ ...r })); },   // copies: callers can't change the fixture
  };
}
