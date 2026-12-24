/* Candidate model, kept compatible with the Azisly MIS "candidates" table
   (azisly-mis/supabase/schema.sql). Pure JavaScript: no DOM, no network.
   If the MIS schema changes, change this file first. */

// Columns of public.candidates that this tool reads. upload_id and created_by are not needed.
export const CANDIDATE_FIELDS = ['id', 'name', 'phone', 'email', 'course', 'passing_year',
  'linkedin', 'facebook', 'college', 'created_at'];

// The 14 courses in public.course_rules (short_form -> duration_years).
export const COURSES = {
  BTech: 4, BA: 3, BSc: 3, BCom: 3, BBA: 3, BCA: 3, MA: 2, MSc: 2, MCom: 2,
  MBA: 2, MTech: 2, BMI: 4, 'Dual Tech': 5, PGDM: 2,
};

const PHONE_RX = /^[6-9][0-9]{9}$/;                     // same as the MIS check constraint
const EMAIL_RX = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/;        // same as the MIS check constraint

/** Checks one record against the MIS database constraints. Returns a list of problems (empty = valid). */
export function candidateProblems(c) {
  const p = [];
  if (!c || typeof c !== 'object') return ['Candidate is not an object'];
  if (typeof c.name !== 'string' || c.name.trim().length < 2) p.push('Name needs at least 2 characters');
  if (!PHONE_RX.test(String(c.phone ?? ''))) p.push('Phone must be 10 digits starting with 6-9');
  const email = String(c.email ?? '');
  if (email !== email.toLowerCase() || !EMAIL_RX.test(email)) p.push('Mail ID is not a valid lowercase email');
  if (!Object.hasOwn(COURSES, c.course)) p.push('Course is not one of the 14 MIS courses');
  const y = Number(c.passing_year);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) p.push('Passing year must be between 2000 and 2100');
  if (c.linkedin && !/linkedin/i.test(c.linkedin)) p.push('LinkedIn link is not a LinkedIn link');
  if (c.facebook && !/facebook/i.test(c.facebook)) p.push('Facebook link is not a Facebook link');
  return p;
}

/** The recipient key used for de-duplication: the email, trimmed and lowercased. */
export const recipientKey = c => String(c?.email ?? '').trim().toLowerCase();
