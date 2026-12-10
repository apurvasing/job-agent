'use strict';
// LinkedIn discovery: score visible search results against Apurva's verified
// product profile, save strong matches on LinkedIn, and maintain a local tracker.
// This script never opens Apply or submits an application.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const CDP = process.env.JOB_AGENT_CDP || 'http://127.0.0.1:9223';
const ROOT = __dirname;
const TRACKER = path.join(ROOT, 'job_tracker');
const MIN_SCORE = Number(process.env.JOB_MATCH_THRESHOLD || 65);
const MAX_JOBS = Math.max(1, Math.min(100, Number(process.env.JOB_DISCOVERY_LIMIT || 50)));

const PROFILE = {
  role: ['product manager','senior product manager','technical product manager','group product manager',
    'principal product manager','product lead','director of product','head of product'],
  domains: ['saas','gaming','ecommerce','e-commerce','travel',' fintech','crm','customer experience',
    'customer support','marketplace','consumer technology','b2c','b2b'],
  skills: ['product strategy','product roadmap','roadmap','product lifecycle','0 to 1','0-to-1',
    'growth','monetization','monetisation','retention','conversion','experimentation','a/b testing',
    'sql','tableau','analytics','salesforce','service cloud','crm','generative ai','genai','llm',
    'rag','agentforce','responsible gaming','agile','cross-functional','stakeholder management'],
  leadership: ['engineering','design','data science','cross-functional','stakeholders',
    'product discovery','customer research','prioritization','prioritisation',' go-to-market','gtm']
};
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9+#.-]+/g, ' ').trim();
const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
const jobId = u => (String(u || '').match(/(?:jobs\/view\/|currentJobId=)(\d+)/) || [])[1] || '';
const csv = v => '"' + String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ') + '"';

function scoreJob(title, description) {
  const t = norm(title), d = norm(description), combined = t + ' ' + d;
  const matches = (terms, source) => terms.filter(k => source.includes(norm(k)));
  const roleHits = matches(PROFILE.role, t);
  const domainHits = matches(PROFILE.domains, d);
  const skillHits = matches(PROFILE.skills, d);
  const leadershipHits = matches(PROFILE.leadership, d);
  const roleScore = roleHits.length ? 30 : (/product/.test(t) ? 18 : 0);
  const domainScore = Math.min(20, domainHits.length * 5);
  const skillScore = Math.min(35, skillHits.length * 3.5);
  const leadershipScore = Math.min(15, leadershipHits.length * 3);
  const seniorityScore = /senior|lead|principal|group|director|head/i.test(title) ? 5 : 0;
  const score = Math.min(100, Math.round(roleScore + domainScore + skillScore + leadershipScore + seniorityScore));
  const reasons = [
    ...roleHits.slice(0, 3).map(x => 'Role: ' + x),
    ...domainHits.slice(0, 3).map(x => 'Domain: ' + x),
    ...skillHits.slice(0, 6).map(x => 'Skill: ' + x),
    ...leadershipHits.slice(0, 3).map(x => 'Leadership: ' + x)
  ];
  return { score, reasons, matched: { role: roleHits, domains: domainHits, skills: skillHits, leadership: leadershipHits } };
}

async function main() {
  fs.mkdirSync(TRACKER, { recursive: true });
  const browser = await chromium.connectOverCDP(CDP);
  try {
    const context = browser.contexts()[0];
    const pages = context?.pages().filter(p => !p.isClosed()) || [];
    const page = [...pages].reverse().find(p => /linkedin\.com\/jobs\/(search|collections|view)/i.test(p.url()));
    if (!page) throw new Error('Open a LinkedIn Jobs search-results page in the connected Chrome window first.');
    if (/\/jobs\/view\/\d+/.test(page.url())) {
      throw new Error('You are on a single job page. Open LinkedIn Jobs search results first.');
    }
    console.log('LinkedIn discovery page:', page.url());
    const cards = page.locator('li[data-occludable-job-id], .jobs-search-results__list-item, [data-job-id]');
    const cardCount = await cards.count();
    if (!cardCount) throw new Error('No job cards detected. Ensure LinkedIn search results are loaded and visible.');
    const count = Math.min(cardCount, MAX_JOBS);
    console.log('Loaded job cards:', cardCount, '| scanning:', count, '| threshold:', MIN_SCORE);

    const jsonPath = path.join(TRACKER, 'linkedin-jobs.json');
    let existing = [];
    if (fs.existsSync(jsonPath)) {
      try { existing = JSON.parse(fs.readFileSync(jsonPath, 'utf8')); if (!Array.isArray(existing)) existing = []; } catch { existing = []; }
    }
    const byId = new Map(existing.map(x => [String(x.jobId), x]));
    const results = [];
    for (let i = 0; i < count; i++) {
      const card = cards.nth(i);
      try {
        if (!(await card.isVisible().catch(() => false))) continue;
        const cardInfo = await card.evaluate(el => {
          const a = el.querySelector('a[href*="/jobs/view/"]');
          return {
            href: a?.href || '',
            text: (el.innerText || '').slice(0, 900),
            id: el.getAttribute('data-occludable-job-id') || el.getAttribute('data-job-id') || ''
          };
        });
        const id = jobId(cardInfo.href) || String(cardInfo.id).match(/\d{6,}/)?.[0] || '';
        if (!id) continue;
        await card.click({ timeout: 7000 });
        await page.waitForTimeout(850);
        const detail = await page.evaluate(() => {
          const visible = e => !!e && !!e.getClientRects().length;
          const selectors = ['.jobs-search__job-details--container', '.jobs-details',
            '.job-view-layout', '.jobs-unified-top-card'];
          let root = null;
          for (const s of selectors) {
            const el = [...document.querySelectorAll(s)].find(visible);
            if (el && (el.innerText || '').length > 150) { root = el; break; }
          }
          root ||= document.querySelector('main') || document.body;
          document.querySelectorAll('[data-jobagent-detail-root]').forEach(e => e.removeAttribute('data-jobagent-detail-root'));
          root.setAttribute('data-jobagent-detail-root', '1');
          const title = [...root.querySelectorAll('h1,h2')].map(e => (e.innerText || '').trim())
            .find(x => x.length > 2) || '';
          const company = [...root.querySelectorAll('a[href*="/company/"]')]
            .map(e => (e.innerText || '').trim()).find(Boolean) || '';
          const desc = [...root.querySelectorAll('#job-details,.jobs-description-content__text,[class*="jobs-description"]')]
            .filter(visible).map(e => e.innerText || '').sort((a,b) => b.length-a.length)[0] || '';
          const buttons = [...root.querySelectorAll('button')].filter(visible)
            .map(b => ({ text: (b.innerText || '').trim(), aria: b.getAttribute('aria-label') || '' }));
          return { title, company, description: desc, buttons, text: (root.innerText || '').slice(0, 15000) };
        });
        const title = clean(detail.title || cardInfo.text.split('\n')[0]);
        const company = clean(detail.company || cardInfo.text.split('\n')[1]);
        const description = clean(detail.description || detail.text);
        if (!title || description.length < 120) {
          console.log('SKIP — insufficient job details:', id, title || '(unknown)');
          continue;
        }
        const url = 'https://www.linkedin.com/jobs/view/' + id + '/';
        const match = scoreJob(title, description);
        const prior = byId.get(id);
        let saved = !!prior?.savedOnLinkedIn;
        let saveStatus = saved ? 'already-saved' : 'not-eligible';
        if (match.score >= MIN_SCORE && !saved) {
          const detailRoot = page.locator('[data-jobagent-detail-root="1"]');
          const saveButton = detailRoot.getByRole('button', { name: /^Save$/i });
          const savedButton = detailRoot.getByRole('button', { name: /^Saved$/i });
          if (await savedButton.count() && await savedButton.first().isVisible().catch(() => false)) {
            saved = true; saveStatus = 'already-saved';
          } else if (await saveButton.count() && await saveButton.first().isVisible().catch(() => false)) {
            await saveButton.first().click({ timeout: 6000 });
            await page.waitForTimeout(500);
            const confirmed = await page.getByRole('button', { name: /^Saved$/i }).first().isVisible().catch(() => false);
            saved = confirmed;
            saveStatus = confirmed ? 'saved' : 'save-not-confirmed';
          } else {
            saveStatus = 'save-control-not-found';
          }
        }
        const item = {
          jobId: id, title, company, url, matchScore: match.score,
          matchReasons: match.reasons, matchedTerms: match.matched,
          savedOnLinkedIn: saved, saveStatus,
          status: saved ? 'Saved — ready to review/apply' : (match.score >= MIN_SCORE ? 'Needs save verification' : 'Below match threshold'),
          scannedAt: new Date().toISOString()
        };
        byId.set(id, { ...prior, ...item });
        results.push(item);
        console.log((match.score >= MIN_SCORE ? 'MATCH' : 'SKIP') + ' ' + match.score + '% | ' + title + ' | ' + company + ' | ' + saveStatus);
      } catch (e) {
        console.log('JOB SCAN ERROR #' + (i + 1) + ':', String(e.message || e).split('\n')[0].slice(0, 180));
      }
    }

    const all = [...byId.values()].sort((a,b) => (b.matchScore || 0) - (a.matchScore || 0));
    fs.writeFileSync(jsonPath, JSON.stringify(all, null, 2) + '\n');
    const csvPath = path.join(TRACKER, 'linkedin-jobs.csv');
    const headers = ['jobId','title','company','matchScore','status','savedOnLinkedIn','saveStatus','url','scannedAt','matchReasons'];
    fs.writeFileSync(csvPath, [headers.join(','), ...all.map(x => headers.map(h => csv(h === 'matchReasons' ? (x.matchReasons || []).join('; ') : x[h])).join(','))].join('\n') + '\n');
    const matched = results.filter(x => x.matchScore >= MIN_SCORE);
    const savedCount = results.filter(x => x.savedOnLinkedIn).length;
    console.log('\nDISCOVERY COMPLETE');
    console.log('Scanned:', results.length, '| matched:', matched.length, '| saved/verified:', savedCount);
    console.log('Tracker JSON:', jsonPath);
    console.log('Tracker CSV:', csvPath);
    console.log('No applications were opened or submitted.');
  } finally {
    await browser.close().catch(() => {});
  }
}
main().catch(e => { console.error('\nDISCOVERY STOPPED:', e.message); process.exitCode = 1; });
