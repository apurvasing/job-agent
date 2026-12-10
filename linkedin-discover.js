'use strict';
// LinkedIn discovery: score search results against Apurva's verified product profile
// and save strong matches directly on LinkedIn. This script never opens Apply or submits.
const { chromium } = require('playwright');

const CDP = process.env.JOB_AGENT_CDP || 'http://127.0.0.1:9223';
const MIN_SCORE = Number(process.env.JOB_MATCH_THRESHOLD || 65);
const MAX_JOBS = Math.max(30, Math.min(100, Number(process.env.JOB_DISCOVERY_LIMIT || 100))); 
const TARGET_SAVES = Math.max(1, Math.min(100, Number(process.env.JOB_DISCOVERY_TARGET_SAVES || 30)));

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

async function dismissVerificationDialog(page) {
  const dialogs = page.getByRole('dialog');
  for (let i = 0; i < await dialogs.count(); i++) {
    const dialog = dialogs.nth(i);
    if (!(await dialog.isVisible().catch(() => false))) continue;
    const text = clean(await dialog.innerText().catch(() => ''));
    if (!/verification/i.test(text)) continue;
    const done = dialog.getByRole('button', { name: /^done$/i });
    const close = dialog.getByRole('button', { name: /close/i });
    if (await done.count()) await done.first().click().catch(() => {});
    else if (await close.count()) await close.first().click().catch(() => {});
    await page.waitForTimeout(300);
    console.log('Closed LinkedIn company verification popup.');
  }
}

async function main() {
  const browser = await chromium.connectOverCDP(CDP);
  try {
    const contexts = browser.contexts();
    const context = contexts[0];
    const pages = contexts.flatMap(c => c.pages()).filter(p => !p.isClosed());
    // Prefer an existing LinkedIn Jobs tab. If the user has LinkedIn open on
    // another page (feed, profile, messaging), safely reuse that authenticated
    // tab and navigate it to the configured Jobs search instead of failing.
    const linkedInPages = pages.filter(p => /^https?:\/\/(?:www\.)?linkedin\.com\//i.test(p.url()));
    let page = [...linkedInPages].reverse().find(p => /^https?:\/\/(?:www\.)?linkedin\.com\/jobs(?:\/|\?|$)/i.test(p.url()));
    const defaultSearchUrl = process.env.JOB_DISCOVERY_SEARCH_URL ||
      'https://www.linkedin.com/jobs/search/?keywords=Product%20Manager&geoUrn=%5B%22102713980%22%2C%22104305776%22%5D';
    if (!page && linkedInPages.length) {
      page = linkedInPages[linkedInPages.length - 1];
      console.log('No Jobs tab found; reusing authenticated LinkedIn tab:', page.url());
      await page.goto(defaultSearchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(2800);
    }
    if (!page) {
      const openTabs = pages.map(p => p.url()).slice(0, 12);
      throw new Error('No LinkedIn tab found in the connected Chrome session. Open LinkedIn and sign in, then rerun. Connected tabs: ' + JSON.stringify(openTabs));
    }
    // LinkedIn's SPA often changes the address to /jobs/view/<id>. Discovery must
    // start from search results, so reset a selected-detail URL to the search.
    if (/\/jobs\/view\/\d+/.test(page.url()) ||
        (/\/jobs\/?(?:\?.*)?$/i.test(new URL(page.url()).pathname + new URL(page.url()).search) &&
         !/\/jobs\/(search|collections)(?:\/|\?|$)/i.test(page.url()))) {
      console.log('Returning connected tab to LinkedIn job search:', defaultSearchUrl);
      await page.goto(defaultSearchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(2800);
    }
    if (/\/login(?:\/|\?|$)/i.test(page.url())) {
      throw new Error('LinkedIn redirected this tab to login. Sign in to LinkedIn in the connected Chrome window, then rerun discovery.');
    }
    console.log('LinkedIn discovery page:', page.url());
    await dismissVerificationDialog(page);
    // LinkedIn virtualizes its result list. Scroll the actual ancestor of a
    // job link (identified by overflow + scroll dimensions), not an arbitrary
    // large div. Track unique job IDs because virtualized lists may keep the
    // DOM link count constant while replacing cards as the user scrolls.
    await page.waitForTimeout(2500);
    const scrollRounds = Math.max(12, Math.min(40, Number(process.env.JOB_DISCOVERY_SCROLL_ROUNDS || 24)));
    const observedJobIds = new Set();
    let stagnantRounds = 0;
    for (let n = 0; n < scrollRounds; n++) {
      const state = await page.evaluate(() => {
        const links = [...document.querySelectorAll('a[href*="/jobs/view/"]')];
        const getId = a => (a.href.split('/jobs/view/')[1] || '').split(/[/?#]/)[0];
        const ids = links.map(getId).filter(Boolean);
        const first = links.find(a => a.getClientRects().length);
        let pane = first?.parentElement || null;
        while (pane && pane !== document.body) {
          const style = getComputedStyle(pane);
          const canScroll = pane.scrollHeight > pane.clientHeight + 80 &&
            /(auto|scroll)/.test(style.overflowY + ' ' + style.overflow);
          if (canScroll) break;
          pane = pane.parentElement;
        }
        if (!pane || pane === document.body) {
          const candidates = [...document.querySelectorAll('main, [role="list"], div')]
            .filter(e => e.getClientRects().length && e.scrollHeight > e.clientHeight + 100 &&
              e.querySelector('a[href*="/jobs/view/"]'))
            .sort((a,b) => a.clientHeight - b.clientHeight);
          pane = candidates[0] || document.scrollingElement;
        }
        if (pane) {
          const before = pane.scrollTop;
          pane.scrollTop = Math.min(before + Math.max(550, pane.clientHeight * 0.85), pane.scrollHeight);
          if (pane.scrollTop === before) pane.dispatchEvent(new WheelEvent('wheel', {deltaY: 700, bubbles: true}));
        }
        window.scrollBy(0, 500);
        return { ids, hrefs: links.map(a => a.href).slice(0, 8),
          paneFound: !!pane, paneTag: pane?.tagName || '',
          paneClass: String(pane?.className || '').slice(0, 220),
          paneRole: pane?.getAttribute('role') || '',
          paneOverflow: pane ? getComputedStyle(pane).overflowY : '',
          scrollTop: pane?.scrollTop || 0,
          clientHeight: pane?.clientHeight || 0,
          scrollHeight: pane?.scrollHeight || 0, linkCount: links.length };
      });
      const beforeSize = observedJobIds.size;
      for (const id of state.ids) observedJobIds.add(id);
      await page.waitForTimeout(1100);
      const nowIds = await page.locator('a[href*="/jobs/view/"]').evaluateAll(as =>
        as.map(a => (a.href.split('/jobs/view/')[1] || '').split(/[/?#]/)[0]).filter(Boolean));
      for (const id of nowIds) observedJobIds.add(id);
      if (observedJobIds.size === beforeSize) stagnantRounds++;
      else stagnantRounds = 0;
      console.log('Scroll round', n + 1, '| visible links:', nowIds.length,
        '| unique jobs observed:', observedJobIds.size, '| scroll pane:', state.paneFound,
        '| pane:', state.paneTag + '.' + state.paneClass, '| top/height:', state.scrollTop + '/' + state.scrollHeight);
      if (n === 0) console.log('Initial job hrefs:', JSON.stringify(state.hrefs));
      if (stagnantRounds >= 6) break;
    }
    // Return to the top so the first result remains selectable.
    // LinkedIn frequently changes the outer card markup. Wait for results and
    // fall back to the visible job links if the legacy card selectors are absent.
    const cardSelector = [
      'li[data-occludable-job-id]',
      '.jobs-search-results__list-item',
      '[data-job-id]',
      '.job-card-container',
      '.jobs-search-results-list__list-item',
      'li.scaffold-layout__list-item'
    ].join(', ');
    let cards = page.locator(cardSelector);
    let cardCount = await cards.count();
    if (!cardCount) {
      const jobLinks = page.locator('a[href*="/jobs/view/"]');
      const linkCount = await jobLinks.count();
      console.log('Legacy card selectors found 0; job-detail links found:', linkCount);
      if (linkCount) {
        // The link's parent is a safe minimal fallback; saving is attempted in
        // the selected job details panel if the button is outside this wrapper.
        cards = jobLinks.locator('xpath=..');
        cardCount = await cards.count();
      }
    }
    if (!cardCount) {
      const diagnostics = await page.evaluate(() => ({
        title: document.title,
        url: location.href,
        bodyText: (document.body?.innerText || '').slice(0, 900),
        jobLinks: document.querySelectorAll('a[href*="/jobs/view/"]').length,
        listItems: document.querySelectorAll('[role="listitem"], li').length
      }));
      console.log('Search page diagnostics:', JSON.stringify(diagnostics));
      throw new Error('No LinkedIn job cards or job links detected after waiting. Check whether results loaded or LinkedIn requires sign-in.');
    }
    const count = Math.min(cardCount, MAX_JOBS);
    console.log('Loaded job cards:', cardCount, '| scanning:', count, '| threshold:', MIN_SCORE, '| target verified saves:', TARGET_SAVES, '| locations: India + UAE');
    const uniqueResultIds = await page.locator('a[href*="/jobs/view/"]').evaluateAll(as =>
      [...new Set(as.map(a => (a.href.split('/jobs/view/')[1] || '').split(/[/?#]/)[0]).filter(Boolean))]);
    console.log('Unique job IDs currently in DOM:', uniqueResultIds.length, JSON.stringify(uniqueResultIds.slice(0, 20)));
    if (uniqueResultIds.length <= 1) console.log('WARNING: LinkedIn exposed only one unique job after scrolling; link count may include duplicate links for the same result.');

    const seen = new Set();
    const results = [];
    for (let i = 0; i < count && results.filter(x => x.savedOnLinkedIn).length < TARGET_SAVES; i++) {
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
        // Click the actual job-title link rather than the card wrapper:
        // the wrapper can contain company verification badges that open dialogs.
        const jobLink = card.locator('a[href*="/jobs/view/"]').first();
        if (!(await jobLink.count())) continue;
        await jobLink.click({ timeout: 7000 });
        await page.waitForTimeout(500);
        await dismissVerificationDialog(page);
        await page.waitForTimeout(500);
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
          const titleSelectors = [
            '.job-details-jobs-unified-top-card__job-title',
            '.jobs-unified-top-card__job-title',
            'h1.t-24',
            'h1'
          ];
          let title = '';
          for (const selector of titleSelectors) {
            const candidate = [...root.querySelectorAll(selector)].filter(visible)
              .map(e => (e.innerText || e.textContent || '').trim())
              .find(x => x.length > 2 && !/are these results helpful|was this job relevant|give feedback/i.test(x));
            if (candidate) { title = candidate; break; }
          }
          const company = [...root.querySelectorAll('a[href*="/company/"]')]
            .filter(visible).map(e => (e.innerText || '').trim()).find(Boolean) || '';
          const descCandidates = [...root.querySelectorAll('#job-details,.jobs-description-content__text,[class*="jobs-description"],[class*="job-details"],[class*="description"]')]
            .filter(visible).map(e => e.innerText || '').filter(x => x.trim().length > 100)
            .sort((a,b) => b.length-a.length);
          const desc = descCandidates[0] || '';
          const buttons = [...root.querySelectorAll('button')].filter(visible)
            .map(b => ({ text: (b.innerText || '').trim(), aria: b.getAttribute('aria-label') || '' }));
          return { title, company, description: desc, buttons,
            text: (root.innerText || '').slice(0, 15000),
            rootTag: root.tagName, rootClass: String(root.className || '').slice(0, 180),
            descCandidateCount: descCandidates.length };
        });
        const cardLines = cardInfo.text.split('\n').map(clean).filter(Boolean);
        const cardTitle = cardLines.find(x => x.length > 3 &&
          !/^(save|saved|easy apply|promoted|are these results helpful|was this job relevant)$/i.test(x)) || '';
        const title = clean(detail.title || cardTitle);
        const company = clean(detail.company || cardLines[1] || '');
        const description = clean(detail.description || detail.text);
        if (!title || /are these results helpful|was this job relevant|give feedback/i.test(title) || description.length < 120) {
          console.log('SKIP — insufficient job details:', id, JSON.stringify({
            title, company, descriptionLength: description.length,
            detailTitle: detail.title, rootTag: detail.rootTag, rootClass: detail.rootClass,
            descCandidateCount: detail.descCandidateCount,
            textPreview: clean(detail.text).slice(0, 650)
          }));
          continue;
        }
        const url = 'https://www.linkedin.com/jobs/view/' + id + '/';
        const match = scoreJob(title, description);
        let saved = false;
        let saveStatus = 'below-threshold';
        if (match.score >= MIN_SCORE) {
          const detailRoot = page.locator('[data-jobagent-detail-root="1"]');
          const controls = detailRoot.locator('button, [role="button"]');
          const controlInfo = [];
          for (let c = 0; c < await controls.count(); c++) {
            const el = controls.nth(c);
            if (!(await el.isVisible().catch(() => false))) continue;
            const info = await el.evaluate(e => ({
              text: (e.innerText || e.textContent || '').trim(),
              aria: e.getAttribute('aria-label') || '',
              title: e.getAttribute('title') || '',
              control: e.getAttribute('data-control-name') || '',
              pressed: e.getAttribute('aria-pressed') || ''
            }));
            controlInfo.push({ locator: el, ...info });
          }
          const describe = x => [x.aria, x.title, x.text, x.control].join(' ').replace(/\\s+/g, ' ').trim();
          // Use string checks rather than regex word boundaries: the prior
          // generated regex was double-escaped and never matched "Save the job".
          const savedControl = controlInfo.find(x => {
            const label = describe(x).toLowerCase();
            return label.includes('saved') || label.includes('unsave') || label.includes('remove saved');
          });
          const saveControl = controlInfo.find(x => {
            const label = describe(x).toLowerCase();
            return label.includes('save') && !label.includes('saved') && !label.includes('search');
          });
          if (savedControl) {
            saved = true; saveStatus = 'already-saved';
          } else if (saveControl) {
            await saveControl.locator.click({ timeout: 6000 });
            await page.waitForTimeout(900);
            const after = [];
            for (let c = 0; c < await controls.count(); c++) {
              const el = controls.nth(c);
              if (!(await el.isVisible().catch(() => false))) continue;
              const info = await el.evaluate(e => ({
                text: (e.innerText || e.textContent || '').trim(),
                aria: e.getAttribute('aria-label') || '',
                title: e.getAttribute('title') || '',
                control: e.getAttribute('data-control-name') || ''
              }));
              after.push([info.aria, info.title, info.text, info.control].join(' '));
            }
            saved = after.some(x => {
              const label = x.toLowerCase();
              return label.includes('saved') || label.includes('unsave') || label.includes('remove saved');
            });
            saveStatus = saved ? 'saved-and-verified' : 'save-clicked-not-confirmed';
          } else {
            saveStatus = 'save-button-not-found';
            console.log('SAVE CONTROL DIAGNOSTIC:', JSON.stringify(controlInfo.map(({text,aria,title,control,pressed}) =>
              ({text,aria,title,control,pressed}))));
          }
        }
        const item = {
          jobId: id, title, company, url, matchScore: match.score,
          matchReasons: match.reasons, matchedTerms: match.matched,
          savedOnLinkedIn: saved, saveStatus,
          status: saved ? 'Saved — ready to review/apply' : (match.score >= MIN_SCORE ? 'Needs save verification' : 'Below match threshold'),
          scannedAt: new Date().toISOString()
        };
        seen.add(id);
        results.push(item);
        console.log((match.score >= MIN_SCORE ? 'MATCH' : 'SKIP') + ' ' + match.score + '% | ' + title + ' | ' + company + ' | ' + saveStatus);
      } catch (e) {
        console.log('JOB SCAN ERROR #' + (i + 1) + ':', String(e.message || e).split('\n')[0].slice(0, 180));
      }
    }

    const matched = results.filter(x => x.matchScore >= MIN_SCORE);
    const savedCount = results.filter(x => x.savedOnLinkedIn).length;
    if (results.length === 0) {
      throw new Error('No usable job descriptions were extracted. No jobs were scored or saved; keep the LinkedIn search tab open and share the full diagnostic output above.');
    }
    console.log('\nDISCOVERY COMPLETE');
    console.log('Scanned:', results.length, '| matched:', matched.length, '| saved/verified:', savedCount, '| target:', TARGET_SAVES);
    if (savedCount >= TARGET_SAVES) console.log('Target reached: verified saved jobs are in LinkedIn → My jobs → Saved.');
    else if (savedCount > 0) console.log('Partial result: LinkedIn exposed only enough qualifying jobs to verify ' + savedCount + ' saves; rerun with broader search filters or more scroll rounds.');
    else console.log('No jobs were verified as saved. Check SAVE CONTROL DIAGNOSTIC before treating this run as complete.');
    console.log('No local tracker files were created. No applications were opened or submitted.');
  } finally {
    await browser.close().catch(() => {});
  }
}
main().catch(e => { console.error('\nDISCOVERY STOPPED:', e.message); process.exitCode = 1; });
