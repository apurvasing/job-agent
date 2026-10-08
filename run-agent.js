// Save as run-agent.js. Run: node run-agent.js
// LinkedIn Easy Apply: prepare verified CV, open modal, fill, NEVER submit.
// LinkedIn external Apply: prepare CV, open employer portal, stop for manual handling.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { chromium } = require('playwright');
const { createJobContext, saveJobContext, loadJobContext, bindPortal, assertJobIdentity } = require('./job-context');
process.chdir(__dirname);
const CDP = 'http://127.0.0.1:9222';
function stop(message) { throw new Error(message); }
function safeName(s) { return String(s || '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, ''); }
function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function jobId(url) { const s = String(url || ''); return (s.match(/\/jobs\/view\/(\d+)/) || s.match(/[?&]currentJobId=(\d+)/) || [])[1]; }
function run(script) {
  console.log(`\n========== ${script} ==========`);
  const r = spawnSync(process.execPath, [path.join(__dirname, script)], { stdio: 'inherit', cwd: __dirname, env: process.env });
  if (r.error || r.status !== 0) stop(`${script} failed (${r.error?.message || r.status}). Application not continued.`);
}
async function withBrowser(fn) {
  const browser = await chromium.connectOverCDP(CDP);
  try { return await fn(browser); } finally { await browser.close().catch(() => {}); }
}
async function selectJobPage() {
  return withBrowser(async browser => {
    const ctx = browser.contexts()[0];
    if (!ctx) stop('No connected Chrome context.');
    const pages = ctx.pages().filter(p => !p.isClosed());
    const candidates = pages.map(p => ({ page: p, id: jobId(p.url()), direct: /\/jobs\/view\/\d+/.test(p.url()) })).filter(x => x.id);
    if (!candidates.length) stop('Open a LinkedIn job listing first.');
    // Use the most recently listed job ID; prefer its direct-view tab if present.
    const latest = candidates[candidates.length - 1];
    const selected = [...candidates].reverse().find(x => x.direct && x.id === latest.id) || latest;
    const id = selected.id;
    const directUrl = `https://www.linkedin.com/jobs/view/${id}/`;
    // extract-jd.js and apply.js select the last CDP page; ensure it is our job.
    let page = pages[pages.length - 1];
    if (page !== selected.page || !selected.direct) {
      console.log(`Opening direct job page for ID ${id} in the last browser tab.`);
      await page.goto(directUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    }
    if (!/\/jobs\/view\/\d+/.test(page.url())) stop('Could not open direct LinkedIn job page.');
    await page.waitForTimeout(1600);
    const title = await page.title();
    const parts = title.split('|').map(x => x.trim());
    if (parts.length < 3 || !/linkedin/i.test(parts.at(-1))) stop(`LinkedIn job title not recognized: ${title}`);
    console.log(`Active job: ${parts[0]} | ${parts[1]} | ${id}`);
    return { id, title: parts[0], company: parts[1], url: page.url() };
  });
}
async function verifyCurrentJob(initial) {
  return withBrowser(async browser => {
    const page = browser.contexts()[0]?.pages().at(-1);
    if (!page || jobId(page.url()) !== initial.id) stop('Active LinkedIn job changed. Stopped.');
    const parts = (await page.title()).split('|').map(s => s.trim());
    if (norm(parts[0]) !== norm(initial.title) || norm(parts[1]) !== norm(initial.company)) stop('Active job title/company changed. Stopped.');
  });
}
async function openApplication(initial) {
  return withBrowser(async browser => {
    const ctx = browser.contexts()[0];
    const page = ctx?.pages().at(-1);
    if (!page || jobId(page.url()) !== initial.id) stop('Active job changed before Apply.');

    // LinkedIn can render the form as a modal, an overlay, or a different
    // dialog subtree. Detect the application itself, not just one CSS class.
    async function easyFormReady() {
      return page.evaluate(() => {
        const visible = e => !!e && !!e.getClientRects().length &&
          getComputedStyle(e).visibility !== 'hidden';
        const roots = [...document.querySelectorAll(
          '[role="dialog"], .jobs-easy-apply-modal, [class*="easy-apply-modal"], [class*="easyApplyModal"], .jobs-easy-apply-content, #jobs-apply-form, [class*="jobs-easy-apply"]'
        )].filter(visible);
        const applicationSignals = root => {
          const t = (root.innerText || '').toLowerCase();
          return !!root.querySelector('input[type="file"], #easyApplyUploadedResumeRef') ||
            (/contact info|contact information|resume|upload resume|submit application|review your application/.test(t) &&
             !!root.querySelector('input, select, textarea, button'));
        };
        if (roots.some(applicationSignals)) return true;
        // Some LinkedIn variants use a container without role=dialog.
        const upload = document.querySelector('#easyApplyUploadedResumeRef');
        if (visible(upload)) return true;
        // LinkedIn can show a single-page form without a role=dialog.
        const resumeInputs = [...document.querySelectorAll('input[type="file"]')].filter(visible);
        if (resumeInputs.length) return true;
        const buttons = [...document.querySelectorAll('button')].filter(visible);
        return buttons.some(b => /^submit application$/i.test((b.innerText || '').trim())) ||
          (buttons.some(b => /^(next|review)$/i.test((b.innerText || '').trim())) &&
           roots.some(r => /contact info|resume|application/i.test(r.innerText || '')));
      }).catch(() => false);
    }
    async function waitForEasyForm(ms = 15000) {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        if (await easyFormReady()) return true;
        await page.waitForTimeout(350);
      }
      return false;
    }

    if (await easyFormReady()) {
      console.log('Existing Easy Apply form detected.');
      return 'easy';
    }
    const easy = page.getByRole('button', { name: /^Easy Apply(?:\s|$)/i });
    for (let i = 0; i < await easy.count(); i++) {
      const b = easy.nth(i);
      if (await b.isVisible().catch(() => false) && await b.isEnabled().catch(() => false)) {
        await b.click();
        if (await waitForEasyForm(15000)) {
          console.log('Easy Apply form detected after opening.');
          return 'easy';
        }
        stop('Easy Apply clicked, but application form was not detected within 15 seconds. Leave it open and run node apply.js if visible.');
      }
    }
    // External application: only click LinkedIn Apply; never submit on portal.
    const apply = page.getByRole('button', { name: /^Apply(?:\s|$)/i });
    const applyLinks = page.getByRole('link', { name: /^Apply(?:\s|$)/i });
    let control = null;
    for (const loc of [apply, applyLinks]) {
      for (let i = 0; i < await loc.count(); i++) {
        const item = loc.nth(i);
        if (await item.isVisible().catch(() => false) && await item.isEnabled().catch(() => false)) { control = item; break; }
      }
      if (control) break;
    }
    if (!control) stop('No visible Easy Apply or external Apply control found. No submission attempted.');
    const before = new Set(ctx.pages());
    const oldUrl = page.url();
    console.log('Opening company careers portal from LinkedIn Apply...');
    await control.click();
    let destination = null;
    for (let attempt = 0; attempt < 30; attempt++) {
      const opened = ctx.pages().filter(p => !before.has(p));
      destination = opened.at(-1) || (page.url() !== oldUrl ? page : null);
      if (destination && destination.url() !== 'about:blank') break;
      await page.waitForTimeout(500);
    }
    if (!destination) stop('Apply clicked, but destination tab was not detected. Check browser pop-up blocker.');
    await destination.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
    console.log('EXTERNAL APPLICATION OPENED:', destination.url());
    const saved = loadJobContext(initial.contextId);
    assertJobIdentity(saved, { company: initial.company, title: initial.title });
    const bound = bindPortal(saved, destination.url());
    saveJobContext(bound);
    console.log('JOB CONTEXT SAVED:', bound.id, '| portal:', bound.portalUrl);
    console.log('CV READY:', path.join('CV', safeName(initial.company), safeName(initial.title), 'Apurva_Singh_CV.pdf'));
    console.log('STOPPED: External portals require portal-specific form support. No submission attempted.');
    return 'external';
  });
}

(async () => {
  console.log('\n=== SINGLE-COMMAND JOB AGENT v12.2 (SAFE MODE) ===');
  const initial = await selectJobPage();
  for (const file of ['current_job.json', 'tailored_cv.json', 'cv_audit.json']) if (fs.existsSync(file)) fs.unlinkSync(file);
  run('extract-jd.js');
  const job = JSON.parse(fs.readFileSync('current_job.json', 'utf8'));
  if (jobId(job.url) !== initial.id || norm(job.title) !== norm(initial.title) || norm(job.company) !== norm(initial.company) || String(job.description || '').trim().length < 100) stop('Extracted job/JD mismatch. No CV created.');
  console.log('JOB VERIFIED:', job.company, '|', job.title);
  // Capture the immutable source JD BEFORE clicking Apply, even when the portal opens in a new tab.
  const context = createJobContext({ source: 'LinkedIn', sourceUrl: job.url, sourceJobId: initial.id,
    company: job.company, title: job.title, description: job.description });
  saveJobContext(context);
  initial.contextId = context.id;
  console.log('PERSISTED SOURCE JD:', context.id, '| SHA256:', context.jdSha256);
  run('tailor-cv.js');
  const tailored = JSON.parse(fs.readFileSync('tailored_cv.json', 'utf8'));
  if (norm(tailored.target?.company) !== norm(job.company) || norm(tailored.target?.role) !== norm(job.title)) stop('Tailored CV target mismatch.');
  run('audit-cv.js');
  if (JSON.parse(fs.readFileSync('cv_audit.json', 'utf8')).status !== 'PASS') stop('Factual CV audit failed.');
  run('validate-cv.js');
  run('generate-cv.js'); // DO NOT modify the existing PDF generator.
  const pdf = path.join(__dirname, 'CV', safeName(job.company), safeName(job.title), 'Apurva_Singh_CV.pdf');
  if (!fs.existsSync(pdf) || fs.statSync(pdf).size < 1000 || fs.statSync(pdf).mtimeMs < Date.parse(job.extractedAt) - 2000) stop('Fresh PDF missing or stale.');
  console.log('VERIFIED CV:', pdf);
  await verifyCurrentJob(initial);
  const mode = await openApplication(initial);
  if (mode === 'easy') {
    console.log('Starting safe Easy Apply automation. Final Submit will NEVER be clicked.');
    run('apply.js');
  }
})().catch(err => { console.error('\nSTOPPED:', err.message); process.exitCode = 1; });
