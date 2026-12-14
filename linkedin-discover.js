'use strict';
// LinkedIn discovery: score search results against Apurva's verified product profile
// and save strong matches directly on LinkedIn. This script never opens Apply or submits.
const { chromium } = require('playwright');
const fs = require('node:fs');
const crypto = require('node:crypto');

const CDP = process.env.JOB_AGENT_CDP || 'http://127.0.0.1:9223';
const MIN_SCORE = Number(process.env.JOB_MATCH_THRESHOLD || 65);
const MAX_JOBS = Math.max(30, Math.min(100, Number(process.env.JOB_DISCOVERY_LIMIT || 100))); 
const TARGET_SAVES = Math.max(1, Math.min(100, Number(process.env.JOB_DISCOVERY_TARGET_SAVES || 30)));
const DIAGNOSTIC_MODE = process.env.JOB_DISCOVERY_DIAGNOSTIC === '1';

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
  // Close LinkedIn overlays that can block the results list or job controls.
  const dialogs = page.getByRole('dialog');
  for (let i = 0; i < await dialogs.count(); i++) {
    const dialog = dialogs.nth(i);
    if (!(await dialog.isVisible().catch(() => false))) continue;
    const text = clean(await dialog.innerText().catch(() => ''));
    const closeCandidates = [
      dialog.getByRole('button', { name: /close|dismiss/i }),
      dialog.locator('button[aria-label*="Close" i]'),
      dialog.locator('button[aria-label*="Dismiss" i]'),
      dialog.locator('button[data-test-modal-close-btn]')
    ];
    let closed = false;
    for (const candidate of closeCandidates) {
      if (await candidate.count()) {
        await candidate.first().click({ timeout: 2500 }).catch(() => {});
        await page.waitForTimeout(350);
        if (!(await dialog.isVisible().catch(() => false))) { closed = true; break; }
      }
    }
    if (!closed && /preferences match|verification/i.test(text)) {
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(300);
      closed = !(await dialog.isVisible().catch(() => false));
    }
    if (closed) console.log('Closed LinkedIn popup:', text.slice(0, 90));
  }
  // Some LinkedIn overlays are not exposed with role=dialog.
  const modalClose = page.locator('[role="dialog"] button[aria-label*="Close" i], .artdeco-modal button[aria-label*="Close" i], button[data-test-modal-close-btn]').first();
  if (await modalClose.count() && await modalClose.isVisible().catch(() => false)) {
    await modalClose.click({ timeout: 2500 }).catch(() => {});
    await page.waitForTimeout(300);
  }
}

async function main() {
  if (DIAGNOSTIC_MODE) {
    const source = fs.readFileSync(__filename);
    console.log('DIAGNOSTIC SOURCE:', JSON.stringify({
      path: __filename, sha256: crypto.createHash('sha256').update(source).digest('hex')
    }));
    console.log('DIAGNOSTIC MODE: Save and Unsave actions are disabled; normal selectors, validation, scoring, and matching remain active.');
  }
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
      const sourcePage = linkedInPages[linkedInPages.length - 1];
      console.log('No Jobs tab found; opening a fresh authenticated LinkedIn search tab from:', sourcePage.url());
      // A clean tab avoids LinkedIn retaining the selected job-details route
      // from Jobs Tracker or a prior /jobs/view page.
      page = await sourcePage.context().newPage();
      await page.goto(defaultSearchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(4500);
    }
    if (!page) {
      const openTabs = pages.map(p => p.url()).slice(0, 12);
      throw new Error('No LinkedIn tab found in the connected Chrome session. Open LinkedIn and sign in, then rerun. Connected tabs: ' + JSON.stringify(openTabs));
    }
    // LinkedIn's SPA often changes the address to /jobs/view/<id>. Discovery must
    // start from search results, so reset a selected-detail URL to the search.
    if (/\/jobs\/(view|search-results|jobs-tracker)(?:\/|\?|$)/i.test(page.url()) &&
        !/\/jobs\/search\/(?:\?|$)/i.test(page.url())) {
      console.log('Current tab is a selected-job/tracker route; opening a clean search tab:', defaultSearchUrl);
      const oldPage = page;
      page = await oldPage.context().newPage();
      await page.goto(defaultSearchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(4500);
    }
    if (/\/login(?:\/|\?|$)/i.test(page.url())) {
      throw new Error('LinkedIn redirected this tab to login. Sign in to LinkedIn in the connected Chrome window, then rerun discovery.');
    }
    console.log('LinkedIn discovery page:', page.url());
    // LinkedIn's newer AI-powered Jobs UI can legitimately use
    // /jobs/search-results/?currentJobId=... while still showing the search
    // results list (for example, "99+ results" plus filters). Do not treat
    // that route alone as a selected-job page. Only stop on actual detail or
    // tracker routes; the DOM/card diagnostics below decide whether results
    // are discoverable and prevent saving from an unverified single link.
    if (/\/jobs\/(view|jobs-tracker)(?:\/|\?|$)/i.test(page.url())) {
      const routeState = await page.evaluate(() => ({
        url: location.href,
        title: document.title,
        visibleJobLinks: [...document.querySelectorAll('a[href*="/jobs/view/"]')].filter(a => a.getClientRects().length).length,
        bodyPreview: (document.body?.innerText || '').slice(0, 700)
      }));
      throw new Error('LinkedIn opened a job-detail or tracker route instead of a searchable results page. No jobs were scanned or saved. Route diagnostic: ' + JSON.stringify(routeState));
    }
    await dismissVerificationDialog(page);
    // Dismiss blocking overlays before touching the results list.
    await dismissVerificationDialog(page);
    await page.waitForTimeout(1200);
    // The split view has a left results column and a right selected-job pane.
    // Select the scrollable container on the left that actually owns job links.
    const scrollRounds = Math.max(12, Math.min(40, Number(process.env.JOB_DISCOVERY_SCROLL_ROUNDS || 24)));
    const observedJobIds = new Set();
    const diagnosticCounts = {
      cardsScanned: 0, descriptionsExtracted: 0, validationPassed: 0,
      rejected: 0, scored: 0, saved: 0
    };
    const rejectDiagnostic = (id, reason) => {
      diagnosticCounts.rejected++;
      console.log('CARD REJECTED:', JSON.stringify({ jobId: id || '', reason }));
    };
    let stagnantRounds = 0;
    let resultsPaneFound = false;
    for (let n = 0; n < scrollRounds; n++) {
      const state = await page.evaluate(() => {
        const getId = e => {
          const key = e.getAttribute('componentkey') || '';
          return (key.match(/job-card-component-ref-(\d+)/) || [])[1] || '';
        };
        const cards = [...document.querySelectorAll('[role="button"][componentkey^="job-card-component-ref-"]')]
          .filter(e => e.getClientRects().length);
        const links = [...document.querySelectorAll('a[href*="/jobs/view/"]')].filter(a => a.getClientRects().length);
        const candidates = [...document.querySelectorAll('main, section, ul, [role="list"], div')]
          .filter(e => e.getClientRects().length && e.scrollHeight > e.clientHeight + 100 &&
            e.querySelector('[role="button"][componentkey^="job-card-component-ref-"]'))
          .map(e => {
            const r = e.getBoundingClientRect();
            const ownCards = [...e.querySelectorAll('[role="button"][componentkey^="job-card-component-ref-"]')]
              .filter(card => card.getClientRects().length);
            const ids = [...new Set(ownCards.map(getId).filter(Boolean))];
            const left = Math.min(...ownCards.map(card => card.getBoundingClientRect().left));
            return { e, ids, left, width: r.width, height: r.height, count: ownCards.length };
          })
          .filter(x => x.width > 180 && x.height > 150)
          .sort((a,b) => a.left - b.left || b.ids.length - a.ids.length || b.count - a.count);
        const chosen = candidates.find(x => x.left < window.innerWidth * 0.55 && x.ids.length) || candidates[0];
        const pane = chosen?.e || null;
        if (pane) {
          pane.scrollTop = Math.min(pane.scrollTop + Math.max(500, pane.clientHeight * 0.8), pane.scrollHeight);
        }
        return {
          ids: chosen?.ids || cards.map(getId).filter(Boolean),
          hrefs: links.map(a => a.href).slice(0, 12),
          cardCount: cards.length,
          paneFound: !!pane, paneClass: String(pane?.className || '').slice(0, 180),
          paneLeft: chosen?.left ?? -1, scrollTop: pane?.scrollTop || 0,
          scrollHeight: pane?.scrollHeight || 0, visibleLinkCount: links.length
        };
      });
      resultsPaneFound ||= state.paneFound;
      const beforeSize = observedJobIds.size;
      for (const id of state.ids) observedJobIds.add(id);
      await page.waitForTimeout(1000);
      const current = await page.evaluate(() => [...document.querySelectorAll('[role="button"][componentkey^="job-card-component-ref-"]')]
        .filter(e => e.getClientRects().length)
        .map(e => (e.getAttribute('componentkey').match(/job-card-component-ref-(\d+)/) || [])[1]).filter(Boolean));
      for (const id of current) observedJobIds.add(id);
      if (observedJobIds.size === beforeSize) stagnantRounds++;
      else stagnantRounds = 0;
      console.log('Results scroll', n + 1, '| visible links:', state.visibleLinkCount, '| visible cards:', state.cardCount,
        '| unique jobs:', observedJobIds.size, '| left pane:', state.paneFound,
        '| pane left:', state.paneLeft, '| scroll:', state.scrollTop + '/' + state.scrollHeight);
      if (n === 0) console.log('Visible job links:', JSON.stringify(state.hrefs));
      if (stagnantRounds >= 6) break;
    }
    if (!resultsPaneFound) console.log('WARNING: Could not identify a dedicated left-side results pane.');
    // Return to the top so the first result remains selectable.
    // LinkedIn frequently changes the outer card markup. Wait for results and
    // fall back to the visible job links if the legacy card selectors are absent.
    const cardSelector = [
      '[role="button"][componentkey^="job-card-component-ref-"]',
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
    if (DIAGNOSTIC_MODE) console.log('DIAGNOSTIC CARDS DISCOVERED:', cardCount);
    const paneDiagnostics = await page.evaluate(() => {
      const visible = e => !!e.getClientRects().length;
      const link = [...document.querySelectorAll('a[href*="/jobs/view/"]')].find(visible);
      let pane = link?.parentElement || null;
      while (pane && pane !== document.body) {
        const r = pane.getBoundingClientRect();
        if (r.left < window.innerWidth * 0.6 && pane.scrollHeight > pane.clientHeight + 100) break;
        pane = pane.parentElement;
      }
      const root = pane || document.querySelector('main') || document.body;
      const selectors = [
        'li','[role="listitem"]','[data-job-id]','[data-occludable-job-id]',
        '[data-view-name*="job"]','[class*="job-card"]','[class*="jobCard"]',
        '[class*="job-result"]','[class*="search-result"]','a[href*="/jobs/view/"]'
      ];
      const counts = Object.fromEntries(selectors.map(sel => [sel, root.querySelectorAll(sel).length]));
      const samples = [...root.querySelectorAll('li, [role="listitem"], [data-job-id], [data-occludable-job-id], [class*="job-card"], [class*="jobCard"], [class*="job-result"], [class*="search-result"]')]
        .filter(visible).slice(0, 12).map(e => ({
          tag:e.tagName, cls:String(e.className||'').slice(0,160),
          jobId:e.getAttribute('data-job-id')||e.getAttribute('data-occludable-job-id')||'',
          text:(e.innerText||'').trim().slice(0,260)
        }));
      return {paneClass:String(root.className||'').slice(0,180),
        paneText:(root.innerText||'').slice(0,1800), counts, samples};
    });
    console.log('LEFT RESULTS DOM DIAGNOSTICS:', JSON.stringify(paneDiagnostics));
    const uniqueResultIds = await page.locator('[role="button"][componentkey^="job-card-component-ref-"], a[href*="/jobs/view/"]').evaluateAll(els =>
      [...new Set(els.map(el => {
        const key = el.getAttribute('componentkey') || '';
        return (key.match(/job-card-component-ref-(\d+)/) || [])[1] ||
          ((el.href || '').match(/jobs\/view\/(\d+)/) || [])[1] || '';
      }).filter(Boolean))]);
    console.log('Unique job IDs currently in DOM:', uniqueResultIds.length, JSON.stringify(uniqueResultIds.slice(0, 20)));
    if (uniqueResultIds.length <= 1) {
      // Fail closed: the AI-powered Jobs UI may expose only the selected
      // detail link while its results list uses a different, currently
      // unknown DOM structure. Never interpret detail-pane wrappers as cards.
      const uiDiagnostics = await page.evaluate(() => {
        const visible = e => !!e.getClientRects().length;
        const anchors = [...document.querySelectorAll('a')].filter(visible).slice(0, 100).map(a => ({
          text: (a.innerText || a.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ').slice(0, 110),
          href: a.getAttribute('href') || ''
        }));
        const scrollableEls = [...document.querySelectorAll('body *')].filter(e => {
          if (!visible(e)) return false;
          const r = e.getBoundingClientRect();
          return r.left < innerWidth * 0.58 && r.width > 180 && r.height > 140 &&
            e.scrollHeight > e.clientHeight + 100;
        });
        const scrollables = scrollableEls.map(e => {
          const r = e.getBoundingClientRect();
          return {
            tag: e.tagName, cls: String(e.className || '').slice(0, 140),
            left: Math.round(r.left), width: Math.round(r.width),
            height: Math.round(r.height), scrollTop: e.scrollTop,
            scrollHeight: e.scrollHeight,
            text: (e.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 700),
            links: [...e.querySelectorAll('a[href]')].filter(visible).slice(0, 12).map(a => ({
              text: (a.innerText || a.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ').slice(0, 90),
              href: a.getAttribute('href') || ''
            }))
          };
        }).sort((a,b) => a.left - b.left || b.scrollHeight - a.scrollHeight).slice(0, 12);
        const leftList = scrollableEls.filter(e => {
          const r = e.getBoundingClientRect();
          return r.left < innerWidth * 0.25 && r.width < innerWidth * 0.5;
        }).sort((a,b) => b.scrollHeight - a.scrollHeight)[0];
        const leftTree = leftList ? [...leftList.querySelectorAll('*')].filter(visible).slice(0, 100).map(e => ({
          tag: e.tagName, role: e.getAttribute('role') || '',
          cls: String(e.className || '').slice(0, 120),
          aria: e.getAttribute('aria-label') || '',
          testid: e.getAttribute('data-testid') || '',
          href: e.getAttribute('href') || '',
          tabindex: e.getAttribute('tabindex') || '',
          text: (e.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 180),
          html: e.outerHTML.slice(0, 420)
        })) : [];
        return { title: document.title, url: location.href,
          bodyPreview: (document.body?.innerText || '').slice(0, 1200),
          anchors, leftScrollables: scrollables, leftTree };
      });
      console.log('AI SEARCH RESULTS UI DIAGNOSTICS:', JSON.stringify(uiDiagnostics));
      throw new Error('Only ' + uniqueResultIds.length + ' unique job-detail link(s) are exposed. Stopping safely rather than treating the selected-job pane as search cards. No jobs were saved.');
    }

    const seen = new Set();
    const results = [];
    for (let i = 0; i < count && (DIAGNOSTIC_MODE || results.filter(x => x.newlySavedOnLinkedIn).length < TARGET_SAVES); i++) {
      if (DIAGNOSTIC_MODE) diagnosticCounts.cardsScanned++;
      const card = cards.nth(i);
      try {
        if (!(await card.isVisible().catch(() => false))) {
          if (DIAGNOSTIC_MODE) {
            const hiddenInfo = await card.evaluate(el => ({
              key: el.getAttribute('componentkey') || '',
              text: (el.innerText || '').slice(0, 900),
              id: el.getAttribute('data-occludable-job-id') || el.getAttribute('data-job-id') || ''
            })).catch(() => ({ key: '', text: '', id: '' }));
            const hiddenId = (hiddenInfo.key.match(/job-card-component-ref-(\d+)/) || [])[1] || hiddenInfo.id;
            const hiddenLines = hiddenInfo.text.split('\n').map(clean).filter(Boolean);
            const hiddenTitle = hiddenLines.find(x => x.length > 3 &&
              !/^(save|saved|easy apply|promoted|are these results helpful|was this job relevant)$/i.test(x)) || '';
            console.log('CARD:', JSON.stringify({ index: i + 1, jobId: hiddenId, cardTitle: hiddenTitle,
              applied: /\bApplied\b/i.test(hiddenInfo.text), saved: /\bSaved\b/i.test(hiddenInfo.text), visible: false }));
            rejectDiagnostic(hiddenId, 'Card is not visible.');
          }
          continue;
        }
        const cardInfo = await card.evaluate(el => {
          const a = el.querySelector('a[href*="/jobs/view/"]');
          const componentKey = el.getAttribute('componentkey') || '';
          const componentId = (componentKey.match(/job-card-component-ref-(\d+)/) || [])[1] || '';
          return {
            href: a?.href || '',
            text: (el.innerText || '').slice(0, 900),
            id: componentId || el.getAttribute('data-occludable-job-id') || el.getAttribute('data-job-id') || ''
          };
        });
        const id = jobId(cardInfo.href) || String(cardInfo.id).match(/\d{6,}/)?.[0] || '';
        const cardLines = cardInfo.text.split('\n').map(clean).filter(Boolean);
        const cardTitle = cardLines.find(x => x.length > 3 &&
          !/^(save|saved|easy apply|promoted|are these results helpful|was this job relevant)$/i.test(x)) || '';
        const cardApplied = /\bApplied\b/i.test(cardInfo.text);
        const cardSaved = /\bSaved\b/i.test(cardInfo.text);
        if (DIAGNOSTIC_MODE) console.log('CARD:', JSON.stringify({
          index: i + 1, jobId: id, cardTitle, applied: cardApplied, saved: cardSaved
        }));
        if (!id) {
          if (DIAGNOSTIC_MODE) rejectDiagnostic('', 'No job ID extracted from card href or component key.');
          continue;
        }
        // Click the actual job-title link rather than the card wrapper:
        // the wrapper can contain company verification badges that open dialogs.
        if (cardApplied) {
          console.log('SKIP — already applied:', id, clean(cardInfo.text).slice(0, 120));
          if (DIAGNOSTIC_MODE) rejectDiagnostic(id, 'Card text marks the job Applied.');
          continue;
        }
        // In LinkedIn's AI-powered results UI, each result is a role=button
        // card keyed by job ID; it has no /jobs/view/ anchor. Click that card.
        const jobLink = card.locator('a[href*="/jobs/view/"]').first();
        try {
          if (await jobLink.count()) await jobLink.click({ timeout: 7000 });
          else await card.click({ timeout: 7000 });
          if (DIAGNOSTIC_MODE) console.log('CARD CLICK:', JSON.stringify({ jobId: id, succeeded: true }));
        } catch (e) {
          if (DIAGNOSTIC_MODE) console.log('CARD CLICK:', JSON.stringify({ jobId: id, succeeded: false, error: String(e.message || e) }));
          throw e;
        }
        await page.waitForTimeout(500);
        await dismissVerificationDialog(page);
        await page.waitForTimeout(500);
        if (DIAGNOSTIC_MODE) console.log('SELECTED JOB URL:', JSON.stringify({
          jobId: id, url: page.url(), currentJobId: new URL(page.url()).searchParams.get('currentJobId')
        }));
        const detail = await page.evaluate(() => {
          const visible = e => !!e && !!e.getClientRects().length;
          const selectedJobId = new URL(location.href).searchParams.get('currentJobId') || '';
          const titleLink = [...document.querySelectorAll('a[href*="/jobs/view/"]')]
            .find(a => visible(a) && selectedJobId &&
              (a.href.match(/jobs\/view\/(\d+)/) || [])[1] === selectedJobId &&
              a.getBoundingClientRect().left > window.innerWidth * 0.4);
          let root = null;
          for (let el = titleLink; el && el !== document.body; el = el.parentElement) {
            const rect = el.getBoundingClientRect();
            const hasAboutHeading = [...el.querySelectorAll('h1,h2,h3,[role="heading"]')]
              .some(h => visible(h) && (h.innerText || h.textContent || '').trim().toLowerCase() === 'about the job');
            const hasSaveControl = [...el.querySelectorAll('button,[role="button"]')].some(b => {
              const label = [b.getAttribute('aria-label'), b.getAttribute('title'), b.innerText, b.textContent]
                .filter(Boolean).join(' ').toLowerCase();
              return visible(b) && label.includes('save');
            });
            if (visible(el) && rect.left > window.innerWidth * 0.4 &&
                hasAboutHeading && hasSaveControl && el.contains(titleLink)) {
              root = el;
              break;
            }
          }
          if (!root || !titleLink || !root.contains(titleLink)) return { currentJobId: selectedJobId,
            titleLinkFound: !!titleLink,
            titleLinkJobId: (titleLink?.href.match(/jobs\/view\/(\d+)/) || [])[1] || '',
            title: '', company: '', description: '', buttons: [], text: '',
            rootTag: '', rootClass: '', descCandidateCount: 0, rootFound: false,
            appliedStatus: false, saveState: 'unknown' };
          document.querySelectorAll('[data-jobagent-detail-root]').forEach(e => e.removeAttribute('data-jobagent-detail-root'));
          root.setAttribute('data-jobagent-detail-root', '1');
          const titleSelectors = [
            '.job-details-jobs-unified-top-card__job-title',
            '.jobs-unified-top-card__job-title',
            'h1.t-24',
            'h1'
          ];
          let title = root.contains(titleLink)
            ? (titleLink.innerText || titleLink.textContent || '').trim() : '';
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
          const aboutHeading = [...root.querySelectorAll('h1,h2,h3,[role="heading"]')]
            .find(h => visible(h) && (h.innerText || h.textContent || '').trim().toLowerCase() === 'about the job');
          const aboutSection = aboutHeading?.parentElement?.parentElement;
          const desc = descCandidates[0] || (aboutSection && root.contains(aboutSection) ? aboutSection.innerText : '') || '';
          const buttons = [...root.querySelectorAll('button')].filter(visible)
            .map(b => ({ text: (b.innerText || '').trim(), aria: b.getAttribute('aria-label') || '' }));
          const saveControls = [...root.querySelectorAll('button,[role="button"]')].filter(visible).map(b => ({
            text: (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim(),
            aria: (b.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim(),
            title: (b.getAttribute('title') || '').replace(/\s+/g, ' ').trim()
          }));
          const savedControl = saveControls.find(b =>
            /^unsave the job$/i.test(b.aria) || /^unsave the job$/i.test(b.title) || /^saved$/i.test(b.text));
          const unsavedControl = saveControls.find(b =>
            /^save the job$/i.test(b.aria) || /^save the job$/i.test(b.title) || /^save$/i.test(b.text));
          const saveState = savedControl ? 'saved' : unsavedControl ? 'unsaved' : 'unknown';
          const statusElements = [...root.querySelectorAll(
            '[data-test-job-state], [class*="application-status" i], [aria-label*="Applied" i], button'
          )].filter(visible);
          const appliedStatus = statusElements.some(e => {
            const label = (e.getAttribute('aria-label') || e.getAttribute('title') || e.innerText || e.textContent || '')
              .replace(/\s+/g, ' ').trim();
            return /^(applied|application submitted)$/i.test(label);
          });
          return { currentJobId: selectedJobId, titleLinkFound: !!titleLink,
            titleLinkJobId: (titleLink.href.match(/jobs\/view\/(\d+)/) || [])[1] || '',
            title, company, description: desc, buttons, rootFound: true, appliedStatus, saveState,
            text: (root.innerText || '').slice(0, 15000),
            rootTag: root.tagName, rootClass: String(root.className || '').slice(0, 180),
            descCandidateCount: descCandidates.length };
        });
        if (DIAGNOSTIC_MODE) console.log('DETAIL ROOT:', JSON.stringify({
          currentJobId: detail.currentJobId,
          jobId: id, titleLinkFound: detail.titleLinkFound, titleLinkJobId: detail.titleLinkJobId,
          rootFound: detail.rootFound, saveState: detail.saveState
        }));
        if (!detail.rootFound) {
          console.log('SKIP — selected job details panel not found:', id);
          if (DIAGNOSTIC_MODE) {
            const reason = !detail.titleLinkFound
              ? 'No visible right-side title link matched currentJobId.'
              : detail.titleLinkJobId !== id
                ? 'Selected title-link job ID (' + detail.titleLinkJobId + ') does not match card job ID (' + id + ').'
                : 'No visible right-side ancestor contained the exact About the job heading and a Save/Unsave control.';
            rejectDiagnostic(id, reason);
          }
          continue;
        }
        if (DIAGNOSTIC_MODE && detail.saveState === 'saved') diagnosticCounts.saved++;
        const title = clean(detail.title || cardTitle);
        const company = clean(detail.company || cardLines[1] || '');
        const description = clean(detail.description || detail.text);
        if (DIAGNOSTIC_MODE) {
          if (description.length) diagnosticCounts.descriptionsExtracted++;
          console.log('EXTRACTED DETAILS:', JSON.stringify({
            jobId: id, title, company, cleanedDescriptionLength: description.length,
            descriptionFirst300: description.slice(0, 300)
          }));
        }
        if (detail.appliedStatus) {
          console.log('SKIP — LinkedIn marks this job as applied:', id);
          if (DIAGNOSTIC_MODE) rejectDiagnostic(id, 'Selected details status marks the job Applied.');
          continue;
        }
        const validationFailures = [];
        if (!title) validationFailures.push('Missing title.');
        if (/are these results helpful|was this job relevant|give feedback/i.test(title)) validationFailures.push('Title is feedback text.');
        if (description.length < 120) validationFailures.push('Cleaned description is shorter than 120 characters.');
        const validationPassed = validationFailures.length === 0;
        if (DIAGNOSTIC_MODE && validationPassed) diagnosticCounts.validationPassed++;
        if (!validationPassed) {
          console.log('SKIP — insufficient job details:', id, JSON.stringify({
            title, company, descriptionLength: description.length,
            detailTitle: detail.title, rootTag: detail.rootTag, rootClass: detail.rootClass,
            descCandidateCount: detail.descCandidateCount,
            textPreview: clean(detail.text).slice(0, 650)
          }));
          if (DIAGNOSTIC_MODE) rejectDiagnostic(id, validationFailures.join(' '));
          continue;
        }
        if (DIAGNOSTIC_MODE) console.log('DESCRIPTION VALIDATION:', JSON.stringify({ jobId: id, passed: true, threshold: 120 }));
        const url = 'https://www.linkedin.com/jobs/view/' + id + '/';
        const match = scoreJob(title, description);
        if (DIAGNOSTIC_MODE) diagnosticCounts.scored++;
        let saved = false;
        let newlySavedOnLinkedIn = false;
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
          const savedControl = detail.saveState === 'saved';
          const saveControl = detail.saveState === 'unsaved' && controlInfo.find(x =>
            /^save the job$/i.test(x.aria.trim()) || /^save the job$/i.test(x.title.trim()) || /^save$/i.test(x.text.trim()));
          if (savedControl) {
            saved = true; saveStatus = 'already-saved';
          } else if (saveControl) {
            if (DIAGNOSTIC_MODE) {
              saveStatus = 'diagnostic-save-disabled';
              console.log('SAVE ACTION SUPPRESSED:', JSON.stringify({ jobId: id, reason: 'Diagnostic mode.' }));
            } else {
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
              newlySavedOnLinkedIn = saved;
              saveStatus = saved ? 'saved-and-verified' : 'save-clicked-not-confirmed';
            }
          } else {
            saveStatus = 'save-button-not-found';
            console.log('SAVE CONTROL DIAGNOSTIC:', JSON.stringify(controlInfo.map(({text,aria,title,control,pressed}) =>
              ({text,aria,title,control,pressed}))));
          }
        }
        const item = {
          jobId: id, title, company, url, matchScore: match.score,
          matchReasons: match.reasons, matchedTerms: match.matched,
          savedOnLinkedIn: saved, newlySavedOnLinkedIn, saveStatus,
          status: saved ? 'Saved — ready to review/apply' : (match.score >= MIN_SCORE ? 'Needs save verification' : 'Below match threshold'),
          scannedAt: new Date().toISOString()
        };
        seen.add(id);
        results.push(item);
        console.log((match.score >= MIN_SCORE ? 'MATCH' : 'SKIP') + ' ' + match.score + '% | ' + title + ' | ' + company + ' | ' + saveStatus);
        if (DIAGNOSTIC_MODE && match.score < MIN_SCORE) rejectDiagnostic(id, 'Score below existing match threshold: ' + match.score + ' < ' + MIN_SCORE + '.');
      } catch (e) {
        console.log('JOB SCAN ERROR #' + (i + 1) + ':', String(e.message || e).split('\n')[0].slice(0, 180));
        if (DIAGNOSTIC_MODE) {
          rejectDiagnostic('', 'Exception while scanning card #' + (i + 1) + '.');
          console.error('JOB SCAN STACK #' + (i + 1) + ':', e.stack || e);
        }
      }
    }

    const matched = results.filter(x => x.matchScore >= MIN_SCORE);
    const savedCount = results.filter(x => x.savedOnLinkedIn).length;
    const newlySavedCount = results.filter(x => x.newlySavedOnLinkedIn).length;
    if (DIAGNOSTIC_MODE) console.log('DIAGNOSTIC FINAL COUNTS:', JSON.stringify({
      cardsDiscovered: cardCount,
      ...diagnosticCounts,
      savedOnLinkedInConfirmedInResults: savedCount,
      saveActionsDisabled: true
    }));
    if (results.length === 0) {
      throw new Error('No usable job descriptions were extracted. No jobs were scored or saved; keep the LinkedIn search tab open and share the full diagnostic output above.');
    }
    console.log('\nDISCOVERY COMPLETE');
    console.log('Scanned:', results.length, '| matched:', matched.length, '| saved/verified:', savedCount, '| target:', TARGET_SAVES);
    if (newlySavedCount >= TARGET_SAVES) console.log('Target reached: ' + newlySavedCount + ' newly saved jobs were verified in LinkedIn → My jobs → Saved.');
    else if (newlySavedCount > 0) console.log('Partial result: LinkedIn confirmed ' + newlySavedCount + ' newly saved jobs; rerun with broader search filters or more scroll rounds.');
    else console.log('No newly saved jobs were verified. Check SAVE CONTROL DIAGNOSTIC before treating this run as complete.');
    console.log('No local tracker files were created. No applications were opened or submitted.');
  } finally {
    await browser.close().catch(() => {});
  }
}
main().catch(e => { console.error('\nDISCOVERY STOPPED:', e.message); process.exitCode = 1; });
