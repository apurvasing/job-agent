'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { loadJobContext, saveJobContext, bindPortal } = require('./job-context');
const { writeReview } = require('./final-review');

const JOB_ID = 'c3c800187e0b8f0101e0';
const PORTAL_PREFIX = 'https://careers.kula.ai/wadhwani-ai/34399-';
const FIELDS = [
  ['Enter first name', 'firstName'],
  ['Enter last name', 'lastName'],
  ['Enter email', 'email'],
  ['Add phone number', 'phone'],
  ['Enter linkedin url', 'linkedin'],
  ['Enter current salary', 'currentSalary'],
  ['Enter expected salary', 'expectedSalary'],
  ['Enter notice period', 'noticePeriod'],
  ['Enter current location', 'currentLocation']
];

function getValues() {
  const filename = path.join(__dirname, 'kula-answers.json');
  if (!fs.existsSync(filename)) throw Error('Create local kula-answers.json with confirmed field values before live prefill.');
  const data = JSON.parse(fs.readFileSync(filename, 'utf8'));
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid kula-answers.json');
  return data;
}
async function prefill(page, values) {
  // Kula renders both tabs in the DOM but hides the application controls
  // until the user selects the Application form tab.
  const firstName = page.getByPlaceholder('Enter first name', { exact: true });
  if (!(await firstName.isVisible().catch(() => false))) {
    const tabs = page.getByRole('tab', { name: /application form/i });
    if (await tabs.count() === 1 && await tabs.isVisible()) {
      await tabs.click({ timeout: 5000 });
    } else {
      const controls = page.getByText('Application form', { exact: true });
      let clicked = false;
      for (let i = 0; i < await controls.count(); i++) {
        const item = controls.nth(i);
        if (await item.isVisible().catch(() => false)) {
          await item.click({ timeout: 5000 });
          clicked = true;
          break;
        }
      }
      if (!clicked) throw Error('Application form tab could not be opened; stopped safely.');
    }
  }
  await firstName.waitFor({ state: 'visible', timeout: 8000 });
  const filled = [], unresolved = [];
  for (const [placeholder, key] of FIELDS) {
    const value = values[key];
    if (value === null || value === undefined || String(value).trim() === '') {
      unresolved.push(key + ': no confirmed value');
      continue;
    }
    const field = page.getByPlaceholder(placeholder, { exact: true });
    if (await field.count() !== 1) { unresolved.push(key + ': field not unique'); continue; }
    if (!(await field.isVisible().catch(() => false))) { unresolved.push(key + ': field hidden'); continue; }
    await field.fill(String(value), { timeout: 5000 });
    if (await field.inputValue() !== String(value)) throw Error('Verification failed: ' + key);
    filled.push(key);
  }
  // Explicitly confirmed in the conversation: Yes, open to relocating.
  const yes = page.getByRole('radio', { name: 'Yes', exact: true });
  if (await yes.count() === 1) {
    // Chakra renders a visually overlaid radio input; click the visible
    // associated label rather than the intercepted native input.
    const radioLabel = page.locator('label').filter({ has: yes });
    if (await radioLabel.count() === 1 && await radioLabel.isVisible()) {
      await radioLabel.click({ timeout: 5000 });
    } else {
      const matching = page.getByText('Yes', { exact: true });
      let clicked = false;
      for (let i = 0; i < await matching.count(); i++) {
        const candidate = matching.nth(i);
        if (await candidate.isVisible().catch(() => false)) {
          await candidate.click({ timeout: 5000 });
          clicked = true;
          break;
        }
      }
      if (!clicked) throw Error('Visible relocation Yes label not found');
    }
    if (!await yes.isChecked()) throw Error('Relocation verification failed');
    filled.push('openToRelocate=Yes');
  } else unresolved.push('openToRelocate: radio not unique');
  unresolved.push('Education: searchable dropdowns/dates require reconciliation');
  unresolved.push('Experience: searchable dropdowns/dates require reconciliation');
  unresolved.push('Resume: upload requires current job-specific audited PDF');
  unresolved.push('Free-text questions: review required');
  return { filled, unresolved };
}
async function main() {
  const args = process.argv.slice(2);
  const live = args.includes('--fill');
  if (args.some(a => a !== '--fill')) throw Error('Usage: node kula-prefill.js [--fill]');
  let job = loadJobContext(JOB_ID);
  if (job.sourceJobId !== '4460007638' || job.company !== 'Wadhwani AI Global' ||
      job.title !== 'AI Transformation Lead - Health') throw Error('Wrong saved job');
  const values = getValues();
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  try {
    const page = browser.contexts().flatMap(c => c.pages()).find(p => p.url().startsWith(PORTAL_PREFIX));
    if (!page) throw Error('Kula job tab is not open');
    const title = await page.title();
    if (!title.includes('AI Transformation Lead - Health') || !title.includes('Wadhwani AI Global')) throw Error('Portal job identity mismatch');
    if (!live) {
      console.log('DRY RUN ONLY. Values available:', FIELDS.filter(([,k]) => values[k] != null && String(values[k]).trim()).map(([,k])=>k).join(', '));
      console.log('Run with --fill to fill verified basic fields; NO SUBMISSION.');
      return;
    }
    job = bindPortal(job, page.url());
    const result = await prefill(page, values);
    job.screeningAnswers = (job.screeningAnswers || []).filter(a=>a.question!=='Open to relocate?');
    if (result.filled.includes('openToRelocate=Yes')) job.screeningAnswers.push({question:'Open to relocate?',answer:'Yes',provenance:'User confirmed in chat',confidence:'HIGH'});
    job.validation = { status:'PENDING', filled:result.filled };
    job.unresolved = result.unresolved;
    saveJobContext(job);
    console.log('Filled and verified:', result.filled.join(', ') || 'None');
    console.log('Remaining:', result.unresolved.join(' | '));
    writeReview(job.id);
    console.log('STOPPED BEFORE FINAL SUBMISSION. Application NOT submitted.');
  } finally { await browser.close(); }
}
if (require.main===module) main().catch(e=>{console.error('STOPPED:',e.message);process.exitCode=1});
module.exports={FIELDS,prefill};
