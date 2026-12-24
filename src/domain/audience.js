/* Audience rules: filtering, search, facets, paging, selection and recipient de-duplication.
   Pure: no DOM, no storage. Filters use OR within a filter and AND across filters. */

export const PAGE_SIZE = 25;

/** filters: { courses: string[], years: number[], q: string }. Empty list or text = no restriction. */
export const emptyFilters = () => ({ courses: [], years: [], q: '' });

function matchesQuery(c, q) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return true;
  const text = [c.name, c.email, c.college, c.course].map(v => String(v ?? '').toLowerCase());
  if (text.some(v => v.includes(s))) return true;
  const digits = s.replace(/\D/g, '');
  return digits.length >= 3 && digits.length === s.replace(/[\s+\-()]/g, '').length && String(c.phone ?? '').includes(digits);
}
const inCourses = (c, courses) => !courses?.length || courses.includes(c.course);
const inYears = (c, years) => !years?.length || years.map(Number).includes(Number(c.passing_year));

/** Candidates that match every active filter: (course A OR course B) AND (year X OR year Y) AND search. */
export function filterCandidates(list, f = emptyFilters()) {
  return list.filter(c => inCourses(c, f.courses) && inYears(c, f.years) && matchesQuery(c, f.q));
}

/** Newest first, then by name, so the order is stable. */
export function sortCandidates(list) {
  return [...list].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || String(a.name).localeCompare(String(b.name)));
}

/**
 * Option counts for the filter menus. Each menu counts Candidates that match all the OTHER filters,
 * so the numbers show what picking that option would add.
 * Returns { courses: [{ value, count }], years: [{ value, count }] } sorted by value.
 */
export function facets(list, f = emptyFilters()) {
  const courseCounts = new Map(), yearCounts = new Map();
  for (const c of list) {
    if (!matchesQuery(c, f.q)) continue;
    if (inYears(c, f.years)) courseCounts.set(c.course, (courseCounts.get(c.course) || 0) + 1);
    if (inCourses(c, f.courses)) yearCounts.set(Number(c.passing_year), (yearCounts.get(Number(c.passing_year)) || 0) + 1);
  }
  // keep chosen options visible even when their count drops to 0
  for (const v of f.courses || []) if (!courseCounts.has(v)) courseCounts.set(v, 0);
  for (const v of f.years || []) if (!yearCounts.has(Number(v))) yearCounts.set(Number(v), 0);
  const allCourses = new Set(list.map(c => c.course)), allYears = new Set(list.map(c => Number(c.passing_year)));
  for (const v of allCourses) if (!courseCounts.has(v)) courseCounts.set(v, 0);
  for (const v of allYears) if (!yearCounts.has(v)) yearCounts.set(v, 0);
  return {
    courses: [...courseCounts].map(([value, count]) => ({ value, count })).sort((a, b) => a.value.localeCompare(b.value)),
    years: [...yearCounts].map(([value, count]) => ({ value, count })).sort((a, b) => a.value - b.value),
  };
}

/** One page of a list. page is 0-based and is clamped into range. */
export function paginate(list, page, size = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const p = Math.min(Math.max(0, page | 0), pages - 1);
  return { rows: list.slice(p * size, p * size + size), page: p, pages, total: list.length, from: list.length ? p * size + 1 : 0, to: Math.min(list.length, p * size + size) };
}

/* ---------- Selection: a Set of Candidate ids, independent of paging and filters ---------- */

export const selectIds = (sel, ids) => { const s = new Set(sel); ids.forEach(id => s.add(id)); return s; };
export const deselectIds = (sel, ids) => { const s = new Set(sel); ids.forEach(id => s.delete(id)); return s; };
export const toggleId = (sel, id) => (sel.has(id) ? deselectIds(sel, [id]) : selectIds(sel, [id]));
/** Select every Candidate matching the filters, on every page, not just the visible one. */
export const selectAllFiltered = (sel, list, f) => selectIds(sel, filterCandidates(list, f).map(c => c.id));
/** 'all' | 'some' | 'none': how many of `ids` are selected (for a header checkbox). */
export function selectionState(sel, ids) {
  const n = ids.filter(id => sel.has(id)).length;
  return !n ? 'none' : n === ids.length ? 'all' : 'some';
}
/** Drops ids whose Candidate no longer exists (e.g. after clearing data). */
export const pruneSelection = (sel, list) => { const ids = new Set(list.map(c => c.id)); return new Set([...sel].filter(id => ids.has(id))); };

/**
 * The final recipient list for selected ids: one entry per Mail ID (trimmed, lowercased)
 * and per phone, in list order. Returns { recipients, skipped: [{ candidate, reason }] }.
 */
export function resolveRecipients(list, selectedIds) {
  const sel = new Set(selectedIds), emails = new Set(), phones = new Set();
  const recipients = [], skipped = [];
  for (const c of list) {
    if (!sel.has(c.id)) continue;
    const e = String(c.email ?? '').trim().toLowerCase(), p = String(c.phone ?? '').trim();
    if (!e) { skipped.push({ candidate: c, reason: 'No Mail ID' }); continue; }
    if (emails.has(e)) { skipped.push({ candidate: c, reason: 'Same Mail ID as another recipient' }); continue; }
    if (p && phones.has(p)) { skipped.push({ candidate: c, reason: 'Same phone as another recipient' }); continue; }
    emails.add(e); if (p) phones.add(p);
    recipients.push(c);
  }
  return { recipients, skipped };
}
