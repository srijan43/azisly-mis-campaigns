/* Writes the two files used in the founder demonstration (docs/DEMO.md) to demo/. Run: npm run demo:files
   Both hold only fictional people and example.com addresses. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { workbookBuffer } from '../src/services/excel.js';
import { SAMPLE_IMPORT_AOA } from '../src/data/sample-import.js';
import { liveTestResultAoa } from '../src/data/demo.js';

const out = new URL('../demo/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('Demo_candidates_upload.xlsx', out), Buffer.from(workbookBuffer(SAMPLE_IMPORT_AOA, 'Template')));
writeFileSync(new URL('Mergo_live_test_result_redacted.xlsx', out), Buffer.from(workbookBuffer(liveTestResultAoa(), 'Test')));
console.log('demo/ files written');
