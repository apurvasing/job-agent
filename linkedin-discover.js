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
const PAGE_SIZE = 25;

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
const normalizeJobTitle = value => norm(clean(value).replace(/\s*\(verified job\)\s*$/i, ''));
const jobTitlesMatch = (candidate, selected) => {
  const candidateTitle = normalizeJobTitle(candidate);
  return !!candidateTitle && candidateTitle === normalizeJobTitle(selected);
};

function buildSearchPageUrl(baseUrl, keyword, start) {
  const url = new URL(baseUrl);
  url.searchParams.set('keywords', keyword);
  url.searchParams.set('start', String(start));
  return url.toString();
}

function searchKeywords() {
  const roleTerms = [...new Set(PROFILE.role.map(x => clean(x)))];
  const configured = process.env.JOB_DISCOVERY_SEARCH_URL;
  if (!configured) return roleTerms;
  const baseKeyword = clean(new URL(configured).searchParams.get('keywords'));
  return [...new Set([baseKeyword, ...roleTerms].filter(Boolean))];
}

function classifyLocationEligibility({ location = '', workplaceType = '', description = '' }) {
  const text = clean(`${location}\n${description}`);
  const type = clean(workplaceType).toLowerCase();
  const countryAliases = [
    { country: 'India', re: /\b(?:india|indian|bengaluru|bangalore|mumbai|delhi|hyderabad|pune|chennai|gurugram|gurgaon|noida|kolkata|lucknow|jaipur|ahmedabad|kochi|chandigarh)\b/i },
    { country: 'UAE', re: /\b(?:uae|united arab emirates|dubai|abu dhabi|sharjah|ajman|ras al khaimah|fujairah|umm al quwain|al ain)\b/i },
    { country: 'United States', re: /\b(?:united states|u\.?s\.?a?\.?|america|new york|san francisco|seattle|austin|boston|chicago|los angeles)\b/i },
    { country: 'United Kingdom', re: /\b(?:united kingdom|u\.?k\.?|britain|england|scotland|wales|london|manchester|edinburgh)\b/i },
    ...['Canada','Australia','New Zealand','Germany','France','Spain','Italy','Netherlands','Sweden','Norway','Denmark','Switzerland','Poland','Portugal','Ireland','Europe','Singapore','Japan','China','Brazil','Mexico','South Africa','Israel','Saudi Arabia','Qatar','Kuwait','Bahrain','Oman','Egypt','Pakistan','Bangladesh','Sri Lanka','Nepal'].map(country => ({ country, re: new RegExp(`\\b${country.replace(/ /g, '\\s+')}\\b`, 'i') }))
  ];
  const countriesIn = value => countryAliases.filter(x => x.re.test(value)).map(x => x.country);
  const firstCountryIn = value => {
    const matches = countryAliases.flatMap(alias => {
      const match = alias.re.exec(value);
      return match ? [{ country: alias.country, index: match.index }] : [];
    }).sort((a, b) => a.index - b.index);
    return matches[0]?.country || '';
  };
  const restrictionPatterns = [
    /\b(?:must be based|must reside|must live|must be located|residence required|residency required|restricted to|limited to|remote(?: work)? only|only hire(?:d)? in|authorized to work|authorised to work|eligible to work|requires? candidates? to (?:reside|live|be based)|candidates? (?:(?:may|can|must) )?(?:be )?(?:based|located|reside|live)|applicants? (?:(?:may|can|must) )?(?:be )?(?:based|located|reside|live))\s+(?:in|within|from|to)\s+([^.!?;\n]+)/gi,
    /\b(?:must|required to|requires? (?:residence|residency))\s+(?:reside|live|be based|be located|work remotely|in|within|from)\s+(?:in|within|from)?\s*([^.!?;\n]+)/gi
  ];
  const restrictionTargets = [];
  for (const re of restrictionPatterns) for (const match of text.matchAll(re)) restrictionTargets.push(clean(match[1]));
  for (const match of text.matchAll(/\b((?:United States|USA|U\.?S\.?A?\.?|America|United Kingdom|UK|Britain|Canada|Australia|New Zealand|Germany|France|Europe|India|UAE))[- ]only\b/gi)) restrictionTargets.push(clean(match[1]));
  for (const target of restrictionTargets) {
    const country = firstCountryIn(target);
    if (country && country !== 'India' && country !== 'UAE') return { eligibility: 'Excluded', reason: `Job details restrict residence/work eligibility to ${country}.` };
    if (!country) return { eligibility: 'Unclear', reason: `A geographic restriction is stated but its country could not be identified: “${target}”.` };
  }
  const relocationClauses = [...text.matchAll(/\b(?:must relocate|requires? (?:you to )?relocation|requires? (?:you to )?relocat\w*|relocation (?:to|is )?[^.!?;\n]{0,60}\brequired|relocate to)\b[^.!?;\n]*/gi)];
  for (const match of relocationClauses) {
    const phrase = clean(match[0]);
    const preceding = text.slice(Math.max(0, match.index - 60), match.index);
    if (/\b(?:no|not|without|does not|do not|is not|isn't|won't|will not)\b/i.test(preceding) ||
        /\b(?:no|not|without|does not|do not|is not|isn't|won't|will not)\b[^.!?;\n]{0,35}\brelocat(?:e|ion|ing)\b|\brelocation\b[^.!?;\n]{0,70}\b(?:not provided|not available|not offered|unavailable|not required)\b/i.test(phrase)) continue;
    const countries = countriesIn(phrase);
    const foreign = countries.find(country => country !== 'India' && country !== 'UAE');
    if (foreign) return { eligibility: 'Excluded', reason: `Job explicitly requires relocation outside India/UAE to ${foreign}.` };
    if (/\boutside\s+(?:india|uae|the uae)\b/i.test(phrase)) return { eligibility: 'Excluded', reason: `Job explicitly requires relocation outside India/UAE: “${phrase}”.` };
    if (!countries.length) return { eligibility: 'Unclear', reason: `Relocation is required but the destination could not be identified: “${phrase}”.` };
  }
  const locationCountries = countriesIn(location);
  const foreignDisplayedCountry = locationCountries.find(country => country !== 'India' && country !== 'UAE');
  if (foreignDisplayedCountry) return { eligibility: 'Excluded', reason: `Displayed job location is restricted to ${foreignDisplayedCountry}: “${clean(location)}”.` };
  if (/\b(remote)\b/i.test(type) || /\bremote\b/i.test(location)) {
    if (locationCountries.includes('India') || locationCountries.includes('UAE')) {
      return { eligibility: 'Remote eligible', reason: `Displayed remote location is in ${locationCountries.includes('India') ? 'India' : 'the UAE'}.` };
    }
    const locationQualifier = clean(location.replace(/\bremote\b/ig, '').replace(/[()—–-]/g, ' '));
    if (locationQualifier) return { eligibility: 'Unclear', reason: `Remote location qualifier could not be verified: “${locationQualifier}”.` };
    const explicitAllowed = /\b(?:candidates|applicants)\b[^.!?;]{0,70}\b(?:based|reside|resident|located|living|authorized to work|authorised to work|eligible to work)\b[^.!?;]{0,50}\b(?:in|from)\s+(?:india|uae|the uae)\b|\b(?:india|uae|the uae)(?:-based)?\s+(?:candidates|applicants)\b|\b(?:you|this role|this position|the role|the position)\b[^.!?;]{0,70}\b(?:may|can|must|eligible|open|available|based|located|reside|work remotely)\b[^.!?;]{0,50}\b(?:in|from|within)\s+(?:india|uae|the uae)\b|\bmust be (?:based|located|resident)\s+(?:in|from)\s+(?:india|uae|the uae)\b|\bremote(?:ly)?\s+(?:from|within|in)\s+(?:india|uae|the uae)\b/i.test(text);
    const worldwide = /\b(?:anywhere in the world|worldwide (?:candidates|applicants|employees|remote workers)|location[- ]independent|no geographic restrictions|no location restrictions|work from anywhere in the world)\b/i.test(text);
    if (explicitAllowed) return { eligibility: 'Remote eligible', reason: 'Job details explicitly allow candidates based in India/UAE.' };
    if (worldwide) return { eligibility: 'Remote eligible', reason: 'Job details explicitly describe unrestricted worldwide/location-independent work.' };
    return { eligibility: 'Unclear', reason: 'Remote role lacks explicit India/UAE or unrestricted worldwide eligibility.' };
  }
  if (locationCountries.includes('India')) return { eligibility: 'India', reason: 'Displayed on-site/hybrid job location is in India.' };
  if (locationCountries.includes('UAE')) return { eligibility: 'UAE', reason: 'Displayed on-site/hybrid job location is in the UAE.' };
  if (/\b(on[- ]?site|hybrid)\b/i.test(type)) {
    return { eligibility: 'Unclear', reason: 'On-site/hybrid role has no verified India/UAE location.' };
  }
  if (location) return { eligibility: 'Unclear', reason: `Displayed job location could not be verified as India/UAE: “${clean(location)}”.` };
  return { eligibility: 'Unclear', reason: 'Job location/workplace type could not be verified.' };
}

function extractLocationMetadata(lines = [], title = '', company = '') {
  const sourceLines = (Array.isArray(lines) ? lines : String(lines || '').split('\n'))
    .map(clean).filter(Boolean);
  const excludedHeader = [title, company].map(x => clean(x).toLowerCase()).filter(Boolean);
  let workplaceType = '';
  const workplaceLabel = /\b(on[- ]?site|hybrid|remote)\b/i;
  for (const line of sourceLines) {
    if (excludedHeader.includes(line.toLowerCase())) continue;
    const found = line.match(workplaceLabel)?.[1];
    if (found) {
      workplaceType = /^on[- ]?site$/i.test(found) ? 'On-site' : /^hybrid$/i.test(found) ? 'Hybrid' : 'Remote';
      break;
    }
  }

  const ignoredMetadata = /^(?:(?:re)?posted\s+(?:(?:over\s+)?\d+\s+(?:minute|hour|day|week|month|year)s?|today|yesterday|just now)(?:\s+ago)?|\d+\s+(?:minute|hour|day|week|month|year)s?\s+ago|over\s+\d+\s+applicants?|\d+\s+applicants?|(?:over\s+)?\d+\+?\s+(?:people clicked apply|people clicked|applicants?)|actively (?:reviewing applicants?|recruiting)|promoted|easy apply|top choice job|save|saved|applied|full[- ]time|part[- ]time|contract|temporary|internship|volunteer|other|\$?\d[\d,.]*\s*(?:k|m|inr|usd|eur|gbp)?(?:\s*\/.*)?)$/i;
  const workplaceOnly = /^(?:on[- ]?site|hybrid|remote|full[- ]time|part[- ]time|contract|temporary|internship)$/i;
  for (const rawLine of sourceLines) {
    if (excludedHeader.includes(rawLine.toLowerCase())) continue;
    let parts = rawLine.split(/[·|]/).map(clean).filter(Boolean);
    parts = parts.flatMap(part => {
      if (ignoredMetadata.test(part) || workplaceOnly.test(part)) return [];
      const withoutApplicantMetadata = part.replace(/(?:,\s*)?(?:over\s+)?\d+\+?\s+(?:people clicked apply|people clicked|applicants?)\b.*$/i, '');
      const locationPart = clean(withoutApplicantMetadata.replace(workplaceLabel, ' ').replace(/[()—–]/g, ' ').replace(/^[\s,:+-]+|[\s,:+-]+$/g, ''));
      if (!locationPart || excludedHeader.includes(locationPart.toLowerCase())) return [];
      return [locationPart];
    }).filter(part => part && !ignoredMetadata.test(part) && !workplaceOnly.test(part));
    if (!parts.length) continue;
    const candidate = clean(parts.join(', '));
    if (candidate && candidate.length < 140) return { displayedLocation: candidate, workplaceType, rawHeaderLines: sourceLines };
  }
  return { displayedLocation: '', workplaceType, rawHeaderLines: sourceLines };
}

function buildLocationAuditRecord({ jobId, title, values, reasonOverride = '', metadata = {} }) {
  const decision = metadata.locationExtractionFailed
    ? { eligibility: 'Unclear', reason: 'Location extraction failed: neither the selected header nor the job card provided a verifiable location.' }
    : classifyLocationEligibility(values);
  const record = { jobId, title, displayedLocation: values.location || '',
    workplaceType: values.workplaceType || '', locationEligibility: metadata.appliedUninspected ? 'Applied/uninspected' : decision.eligibility,
    appliedUninspected: !!metadata.appliedUninspected,
    exclusionReason: reasonOverride || (decision.eligibility === 'Excluded' || decision.eligibility === 'Unclear' ? decision.reason : '') };
  return { decision, record };
}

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
    const baseSearchUrl = process.env.JOB_DISCOVERY_SEARCH_URL || page.url();
    const keywordsToSearch = searchKeywords();
    const seen = new Set();
    const results = [];
    const locationAudit = [];
    let scannedCards = 0;
    let duplicateIdsSkipped = 0;
    const exhaustedKeywords = new Set();
    const pageIdsByKeyword = new Map(keywordsToSearch.map(keyword => [keyword, new Set()]));
    const diagnosticCounts = {
      cardsScanned: 0, descriptionsExtracted: 0, validationPassed: 0,
      rejected: 0, scored: 0, saved: 0
    };
    const rejectDiagnostic = (id, reason) => {
      diagnosticCounts.rejected++;
      console.log('CARD REJECTED:', JSON.stringify({ jobId: id || '', reason }));
    };
    for (let start = 0; start < MAX_JOBS && scannedCards < MAX_JOBS && (DIAGNOSTIC_MODE || results.filter(x => x.newlySavedOnLinkedIn).length < TARGET_SAVES); start += PAGE_SIZE) {
      for (const keyword of keywordsToSearch) {
        if (exhaustedKeywords.has(keyword)) continue;
        const pageUrl = buildSearchPageUrl(baseSearchUrl, keyword, start);
        console.log('SEARCH PAGE:', JSON.stringify({ keyword, start, url: pageUrl }));
        await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForTimeout(2500);
        await dismissVerificationDialog(page);
    // Dismiss blocking overlays before touching the results list.
    await dismissVerificationDialog(page);
    await page.waitForTimeout(1200);
    // The split view has a left results column and a right selected-job pane.
    // Select the scrollable container on the left that actually owns job links.
    const scrollRounds = Math.max(12, Math.min(40, Number(process.env.JOB_DISCOVERY_SCROLL_ROUNDS || 24)));
    const observedJobIds = new Set();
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
      exhaustedKeywords.add(keyword);
      console.log('PAGINATION NO PROGRESS:', JSON.stringify({ keyword, start, idsOnPage: 0, newIds: 0, action: 'stop paging this keyword' }));
      continue;
    }
    const idsOnPage = await cards.evaluateAll(elements => [...new Set(elements.map(el => {
      const key = el.getAttribute('componentkey') || '';
      const href = el.querySelector('a[href*="/jobs/view/"]')?.href || '';
      return (key.match(/job-card-component-ref-(\d+)/) || [])[1] ||
        (href.match(/jobs\/view\/(\d+)/) || [])[1] ||
        el.getAttribute('data-occludable-job-id') || el.getAttribute('data-job-id') || '';
    }).filter(Boolean))]);
    const priorKeywordIds = pageIdsByKeyword.get(keyword);
    const newIdsForKeyword = idsOnPage.filter(id => !priorKeywordIds.has(id));
    if (start > 0 && newIdsForKeyword.length === 0) {
      exhaustedKeywords.add(keyword);
      console.log('PAGINATION NO PROGRESS:', JSON.stringify({ keyword, start, idsOnPage: idsOnPage.length, newIds: 0, action: 'stop paging this keyword' }));
      continue;
    }
    for (const id of idsOnPage) priorKeywordIds.add(id);
    console.log('PAGINATION PROGRESS:', JSON.stringify({ keyword, start, idsOnPage: idsOnPage.length, newIds: newIdsForKeyword.length }));
    const count = cardCount;
    console.log('Loaded job cards:', cardCount, '| scanning:', count, '| global scan limit:', MAX_JOBS, '| threshold:', MIN_SCORE, '| target verified saves:', TARGET_SAVES, '| locations: India + UAE');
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

    for (let i = 0; i < count && scannedCards < MAX_JOBS && (DIAGNOSTIC_MODE || results.filter(x => x.newlySavedOnLinkedIn).length < TARGET_SAVES); i++) {
      const card = cards.nth(i);
      let auditRecorded = false;
      let scannedId = '';
      let scannedTitle = '';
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
            if (hiddenId) {
              const record = { jobId: hiddenId, title: hiddenTitle, displayedLocation: '', workplaceType: '',
                locationEligibility: 'Unclear', exclusionReason: 'Card was not visible; selected details were not available to verify location eligibility.' };
              locationAudit.push(record);
              console.log('LOCATION DECISION:', JSON.stringify(record));
            }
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
        scannedId = id;
        const cardLines = cardInfo.text.split('\n').map(clean).filter(Boolean);
        const cardTitle = cardLines.find(x => x.length > 3 &&
          !/^(save|saved|easy apply|promoted|are these results helpful|was this job relevant)$/i.test(x)) || '';
        scannedTitle = cardTitle;
        const cardLocationMetadata = extractLocationMetadata(cardLines, cardTitle, cardLines[1] || '');
        const cardApplied = /\bApplied\b/i.test(cardInfo.text);
        const cardSaved = /\bSaved\b/i.test(cardInfo.text);
        if (!id) {
          if (DIAGNOSTIC_MODE) rejectDiagnostic('', 'No job ID extracted from card href or component key.');
          continue;
        }
        if (seen.has(id)) {
          duplicateIdsSkipped++;
          console.log('SKIP — duplicate job ID across query/pages:', id);
          continue;
        }
        seen.add(id);
        scannedCards++;
        if (DIAGNOSTIC_MODE) diagnosticCounts.cardsScanned++;
        const auditLocation = (values, reasonOverride = '', metadata = {}) => {
          const { decision, record } = buildLocationAuditRecord({ jobId: id, title: cardTitle, values, reasonOverride, metadata });
          locationAudit.push(record);
          auditRecorded = true;
          console.log('LOCATION DECISION:', JSON.stringify(record));
          return decision;
        };
        if (DIAGNOSTIC_MODE) console.log('CARD:', JSON.stringify({
          index: i + 1, jobId: id, cardTitle, applied: cardApplied, saved: cardSaved
        }));
        // Click the actual job-title link rather than the card wrapper:
        // the wrapper can contain company verification badges that open dialogs.
        if (cardApplied) {
          auditLocation({ location: cardLocationMetadata.displayedLocation, workplaceType: cardLocationMetadata.workplaceType, description: '' },
            'Applied card skipped before opening details; location eligibility was not verified.', { appliedUninspected: true });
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
        const detail = await page.evaluate(({ expectedJobId, expectedTitle }) => {
          const visible = e => !!e && !!e.getClientRects().length;
          const selectedJobId = new URL(location.href).searchParams.get('currentJobId') || '';
          const currentJobMatchesCard = !!selectedJobId && selectedJobId === expectedJobId;
          const normalizeTitle = value => String(value || '').replace(/\s*\(verified job\)\s*$/i, '')
            .replace(/[^a-z0-9+#.-]+/gi, ' ').toLowerCase().trim().replace(/\s+/g, ' ');
          const titleLink = [...document.querySelectorAll('a[href*="/jobs/view/"]')]
            .find(a => visible(a) && currentJobMatchesCard &&
              (a.href.match(/jobs\/view\/(\d+)/) || [])[1] === selectedJobId &&
              a.getBoundingClientRect().left > window.innerWidth * 0.4);
          let root = null;
          let matchedTitleElement = null;
          let rootDiscoveryMethod = '';
          const rootCandidateDiagnostics = [];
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
              matchedTitleElement = titleLink;
              rootDiscoveryMethod = 'title-link';
              break;
            }
          }

          if (!titleLink) {
            const titleSelectors = [
              '.job-details-jobs-unified-top-card__job-title',
              '.jobs-unified-top-card__job-title',
              '[data-test-job-title]',
              'h1', 'h2', 'h3', '[role="heading"]'
            ];
            const titleElements = [...new Set(titleSelectors.flatMap(selector =>
              [...document.querySelectorAll(selector)]))].filter(visible);
            const titleMatches = titleElements.filter(el => {
              const rect = el.getBoundingClientRect();
              return rect.left > window.innerWidth * 0.4 && normalizeTitle(el.innerText || el.textContent) === normalizeTitle(expectedTitle);
            });
            for (const titleElement of titleMatches) {
              let candidate = titleElement.parentElement;
              for (; candidate && candidate !== document.body; candidate = candidate.parentElement) {
                const rect = candidate.getBoundingClientRect();
                const rightPane = rect.left > window.innerWidth * 0.4 && rect.right <= window.innerWidth + 1;
                const permittedElement = !['BODY', 'MAIN', 'HTML'].includes(candidate.tagName);
                const hasAboutHeading = [...candidate.querySelectorAll('h1,h2,h3,[role="heading"]')]
                  .some(h => visible(h) && (h.innerText || h.textContent || '').trim().toLowerCase() === 'about the job');
                const hasSaveControl = [...candidate.querySelectorAll('button,[role="button"]')].some(b => {
                  const label = [b.getAttribute('aria-label'), b.getAttribute('title'), b.innerText, b.textContent]
                    .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
                  return visible(b) && /^(?:save|saved|save the job|unsave the job)$/i.test(label);
                });
                const checks = { visible: visible(candidate), rightPane, titleMatch: true, headingMatch: hasAboutHeading,
                  saveControlMatch: hasSaveControl, permittedElement };
                rootCandidateDiagnostics.push({ tag: candidate.tagName, className: String(candidate.className || '').slice(0, 120), ...checks,
                  rejectionReason: !checks.visible ? 'candidate is not visible' : !rightPane ? 'candidate is not wholly in the right-side pane' :
                    !permittedElement ? 'broad document container is not an allowed root' : !hasAboutHeading ? 'About the job heading missing' :
                    !hasSaveControl ? 'visible Save/Saved control missing' : '' });
                if (currentJobMatchesCard && checks.visible && rightPane && permittedElement && hasAboutHeading && hasSaveControl && candidate.contains(titleElement)) {
                  root = candidate;
                  matchedTitleElement = titleElement;
                  rootDiscoveryMethod = 'right-pane-title-fallback';
                  break;
                }
              }
              if (root) break;
            }
          }

          const validRootAnchor = titleLink ? !!root && root.contains(titleLink) :
            rootDiscoveryMethod === 'right-pane-title-fallback' && !!matchedTitleElement && root.contains(matchedTitleElement);
          const rootDiagnostics = {
            method: rootDiscoveryMethod || 'unresolved',
            candidateCount: rootCandidateDiagnostics.length,
            currentJobMatchesCard,
            titleMatch: rootDiscoveryMethod === 'right-pane-title-fallback' || (!!titleLink && currentJobMatchesCard),
            headingMatch: !!root,
            saveControlMatch: !!root,
            rejectionReason: !currentJobMatchesCard ? 'currentJobId does not match selected card ID' :
              root ? '' : !titleLink && !rootCandidateDiagnostics.length ? 'no visible right-pane title matched selected card title' :
                rootCandidateDiagnostics.at(-1)?.rejectionReason || 'no candidate satisfied all root checks',
            candidates: rootCandidateDiagnostics.slice(-20)
          };
          if (!root || !validRootAnchor) return { currentJobId: selectedJobId,
            titleLinkFound: !!titleLink,
            titleLinkJobId: (titleLink?.href.match(/jobs\/view\/(\d+)/) || [])[1] || '',
            title: '', company: '', description: '', buttons: [], text: '',
            rootTag: '', rootClass: '', descCandidateCount: 0, rootFound: false,
            appliedStatus: false, saveState: 'unknown', headerLines: [], rootDiagnostics };
          document.querySelectorAll('[data-jobagent-detail-root]').forEach(e => e.removeAttribute('data-jobagent-detail-root'));
          root.setAttribute('data-jobagent-detail-root', '1');
          const titleSelectors = [
            '.job-details-jobs-unified-top-card__job-title',
            '.jobs-unified-top-card__job-title',
            'h1.t-24',
            'h1'
          ];
          let title = matchedTitleElement
            ? (matchedTitleElement.innerText || matchedTitleElement.textContent || '').trim() : '';
          for (const selector of titleSelectors) {
            const candidate = [...root.querySelectorAll(selector)].filter(visible)
              .map(e => (e.innerText || e.textContent || '').trim())
              .find(x => x.length > 2 && !/are these results helpful|was this job relevant|give feedback/i.test(x));
            if (candidate) { title = candidate; break; }
          }
          const company = [...root.querySelectorAll('a[href*="/company/"]')]
            .filter(visible).map(e => (e.innerText || '').trim()).find(Boolean) || '';
          const headerCandidates = [...root.querySelectorAll('div,section,header')].filter(visible)
            .filter(e => e.contains(matchedTitleElement) && [...e.querySelectorAll('button,[role="button"]')].some(b => {
              const label = [b.getAttribute('aria-label'), b.getAttribute('title'), b.innerText, b.textContent].filter(Boolean).join(' ');
              return /save|unsave/i.test(label);
            }))
            .sort((a,b) => a.getBoundingClientRect().height - b.getBoundingClientRect().height);
          const headerLines = (headerCandidates[0]?.innerText || '').split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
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
            titleLinkJobId: (titleLink?.href.match(/jobs\/view\/(\d+)/) || [])[1] || '',
            title, company, description: desc, buttons, rootFound: true, appliedStatus, saveState, headerLines, rootDiagnostics,
            text: (root.innerText || '').slice(0, 15000),
            rootTag: root.tagName, rootClass: String(root.className || '').slice(0, 180),
            descCandidateCount: descCandidates.length };
        }, { expectedJobId: id, expectedTitle: cardTitle });
        const detailLocationMetadata = extractLocationMetadata(detail.headerLines || [], detail.title || cardTitle, detail.company || cardLines[1] || '');
        const displayedLocation = detailLocationMetadata.displayedLocation || cardLocationMetadata.displayedLocation;
        const workplaceType = detailLocationMetadata.workplaceType || cardLocationMetadata.workplaceType;
        const locationSource = detailLocationMetadata.displayedLocation ? 'selected-job-header' :
          cardLocationMetadata.displayedLocation ? 'job-card-fallback' : 'none';
        console.log('LOCATION EXTRACTION:', JSON.stringify({
          jobId: id, rawHeaderLines: detail.headerLines || [],
          cardLocation: cardLocationMetadata.displayedLocation,
          extractedLocation: displayedLocation, workplaceType, source: locationSource
        }));
        if (DIAGNOSTIC_MODE) console.log('DETAIL ROOT:', JSON.stringify({
          currentJobId: detail.currentJobId,
          jobId: id, titleLinkFound: detail.titleLinkFound, titleLinkJobId: detail.titleLinkJobId,
          rootFound: detail.rootFound, saveState: detail.saveState, ...detail.rootDiagnostics
        }));
        if (!detail.rootFound) {
          auditLocation({ location: displayedLocation, workplaceType, description: '' },
            displayedLocation ? '' : 'Location extraction failed because the details root was missing and the job card contained no verifiable location.',
            { locationExtractionFailed: !displayedLocation });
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
        const locationDecision = auditLocation({ location: displayedLocation, workplaceType, description },
          displayedLocation ? '' : 'Location extraction failed: neither the selected header nor the job card provided a verifiable location.',
          { locationExtractionFailed: !displayedLocation });
        if (!['India', 'UAE', 'Remote eligible'].includes(locationDecision.eligibility)) {
          if (DIAGNOSTIC_MODE) rejectDiagnostic(id, locationDecision.reason);
          continue;
        }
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
          displayedLocation, workplaceType,
          locationEligibility: locationDecision.eligibility, locationExclusionReason: '',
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
        if (scannedId && !auditRecorded) {
          const record = { jobId: scannedId, title: scannedTitle, displayedLocation: '', workplaceType: '',
            locationEligibility: 'Unclear', exclusionReason: 'Scan error prevented location verification.' };
          locationAudit.push(record);
          console.log('LOCATION DECISION:', JSON.stringify(record));
        }
        console.log('JOB SCAN ERROR #' + (i + 1) + ':', String(e.message || e).split('\n')[0].slice(0, 180));
        if (DIAGNOSTIC_MODE) {
          rejectDiagnostic('', 'Exception while scanning card #' + (i + 1) + '.');
          console.error('JOB SCAN STACK #' + (i + 1) + ':', e.stack || e);
        }
      }
      }
      }
      if (scannedCards >= MAX_JOBS || (!DIAGNOSTIC_MODE && results.filter(x => x.newlySavedOnLinkedIn).length >= TARGET_SAVES)) break;
    }

    const matched = results.filter(x => x.matchScore >= MIN_SCORE);
    const savedCount = results.filter(x => x.savedOnLinkedIn).length;
    const newlySavedCount = results.filter(x => x.newlySavedOnLinkedIn).length;
    if (DIAGNOSTIC_MODE) console.log('DIAGNOSTIC FINAL COUNTS:', JSON.stringify({
      cardsDiscovered: scannedCards,
      ...diagnosticCounts,
      savedOnLinkedInConfirmedInResults: savedCount,
      saveActionsDisabled: true
    }));
    console.log('LOCATION AUDIT:', JSON.stringify(locationAudit));
    const locationAuditSummary = {
      eligibleIndia: locationAudit.filter(x => x.locationEligibility === 'India').length,
      eligibleUAE: locationAudit.filter(x => x.locationEligibility === 'UAE').length,
      remoteEligible: locationAudit.filter(x => x.locationEligibility === 'Remote eligible').length,
      excluded: locationAudit.filter(x => x.locationEligibility === 'Excluded').length,
      unclear: locationAudit.filter(x => x.locationEligibility === 'Unclear').length,
      appliedUninspected: locationAudit.filter(x => x.appliedUninspected).length,
      duplicateIdsSkipped
    };
    console.log('LOCATION AUDIT SUMMARY:', JSON.stringify(locationAuditSummary));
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

function runLocalRegressionTests() {
  const assert = require('node:assert/strict');
  const cases = [
    ['Bengaluru, India (Hybrid)', 'Bengaluru, India', 'Hybrid'],
    ['Gurgaon, Haryana, India · On-site', 'Gurgaon, Haryana, India', 'On-site'],
    ['Dubai, UAE (Remote)', 'Dubai, UAE', 'Remote'],
    ['Remote — India', 'India', 'Remote'],
    ['Bengaluru, Karnataka, India, 67 people clicked apply', 'Bengaluru, Karnataka, India', ''],
    ['Bengaluru, Karnataka, India, Over 100 people clicked apply', 'Bengaluru, Karnataka, India', ''],
    ['Bengaluru, Karnataka, India, 38 people clicked apply', 'Bengaluru, Karnataka, India', ''],
    ['Bengaluru, Karnataka, India', 'Bengaluru, Karnataka, India', '']
  ];
  for (const [line, expectedLocation, expectedType] of cases) {
    const extracted = extractLocationMetadata([line]);
    assert.equal(extracted.displayedLocation, expectedLocation, line);
    assert.equal(extracted.workplaceType, expectedType, line);
  }

  const postingMetadataCases = [
    ['Bengaluru, Karnataka, India · Reposted 2 weeks ago', 'Bengaluru, Karnataka, India'],
    ['Bengaluru, India · Posted 3 days ago', 'Bengaluru, India'],
    ['Bengaluru, India · Over 100 applicants', 'Bengaluru, India'],
    ['Bengaluru, India · 38 people clicked apply', 'Bengaluru, India']
  ];
  for (const [line, expectedLocation] of postingMetadataCases) {
    const header = extractLocationMetadata([line], 'Product Manager', 'Acme');
    const card = extractLocationMetadata(['Product Manager', 'Acme', line], 'Product Manager', 'Acme');
    assert.equal(header.displayedLocation, expectedLocation, `header: ${line}`);
    assert.equal(card.displayedLocation, expectedLocation, `card: ${line}`);
    assert.equal(header.workplaceType, '', `header must not invent workplace type: ${line}`);
    assert.equal(card.workplaceType, '', `card must not invent workplace type: ${line}`);
  }

  assert.equal(jobTitlesMatch('Product Manager, WhatsApp - India (Verified job)', 'Product Manager, WhatsApp - India'), true);
  assert.equal(jobTitlesMatch('Principal Product Manager', 'Principal Product Manager'), true);
  assert.equal(jobTitlesMatch('Oracle', 'Principal Product Manager'), false, 'company name cannot establish job identity');
  assert.equal(jobTitlesMatch('Mihup.ai', 'Product Manager - AI'), false, 'company name cannot establish job identity');

  const unresolvedRootMisses = [
    ['4477778672', 'Product Manager, WhatsApp - India'],
    ['4473988576', 'Gameberry Labs - Lead Product Manager - Game Design'],
    ['4499965955', 'Principal Product Manager'],
    ['4422399733', 'Product Manager - AI']
  ];
  assert.equal(new Set(unresolvedRootMisses.map(([id]) => id)).size, 4);

  const companyOnly = extractLocationMetadata(['Senior Product Manager – R01571422', 'Brillio'], 'Senior Product Manager – R01571422', 'Brillio');
  assert.equal(companyOnly.displayedLocation, '');
  assert.equal(classifyLocationEligibility({ location: companyOnly.displayedLocation, workplaceType: companyOnly.workplaceType }).eligibility, 'Unclear');
  const companyWithWorkplace = extractLocationMetadata(['Brillio · Hybrid'], 'Senior Product Manager – R01571422', 'Brillio');
  assert.equal(companyWithWorkplace.displayedLocation, '');
  assert.equal(companyWithWorkplace.workplaceType, 'Hybrid');

  // Diagnostic for job 4501354534 supplied Bengaluru but no workplace label.
  const missingWorkplaceHeader = extractLocationMetadata(
    ['Bengaluru, Karnataka, India'], 'Sr. Product Manager Tech, WW Vendor Experience', ''
  );
  assert.equal(missingWorkplaceHeader.displayedLocation, 'Bengaluru, Karnataka, India');
  assert.equal(missingWorkplaceHeader.workplaceType, '');

  const appliedAudit = buildLocationAuditRecord({
    jobId: '123456', title: 'Product Manager',
    values: { location: 'Bengaluru, Karnataka, India', workplaceType: 'Hybrid', description: '' },
    reasonOverride: 'Applied card skipped before opening details; location eligibility was not verified.',
    metadata: { appliedUninspected: true }
  });
  assert.equal(appliedAudit.record.displayedLocation, 'Bengaluru, Karnataka, India');
  assert.equal(appliedAudit.record.workplaceType, 'Hybrid');
  assert.equal(appliedAudit.record.locationEligibility, 'Applied/uninspected');
  assert.equal(appliedAudit.record.appliedUninspected, true);

  const source = fs.readFileSync(__filename, 'utf8');
  const appliedBranch = source.indexOf('if (cardApplied) {');
  const appliedContinue = source.indexOf('continue;', appliedBranch);
  assert(appliedContinue > appliedBranch);
  assert(appliedContinue < source.indexOf('const jobLink', appliedBranch));
  assert(appliedContinue < source.indexOf('scoreJob(title, description)', appliedBranch));
  assert(appliedContinue < source.indexOf('await saveControl.locator.click', appliedBranch));
  const cardMetadataExtraction = source.indexOf('const cardLocationMetadata = extractLocationMetadata(cardLines, cardTitle, cardLines[1] || \'\')');
  assert(cardMetadataExtraction >= 0 && cardMetadataExtraction < appliedBranch);
  assert(source.includes('detailLocationMetadata.displayedLocation || cardLocationMetadata.displayedLocation'));
  assert(source.includes("rootDiscoveryMethod = 'right-pane-title-fallback'"));
  assert(source.includes('if (currentJobMatchesCard && checks.visible && rightPane && permittedElement && hasAboutHeading && hasSaveControl'));
  const missingRootBranch = source.indexOf('if (!detail.rootFound)');
  const missingRootContinue = source.indexOf('continue;', missingRootBranch);
  assert(missingRootBranch >= 0 && missingRootContinue > missingRootBranch);
  assert(missingRootContinue < source.indexOf('scoreJob(title, description)', missingRootBranch));
  assert(missingRootContinue < source.indexOf('await saveControl.locator.click', missingRootBranch));
  assert(source.includes('no visible right-pane title matched selected card title'));
  console.log('Local regressions passed: location extraction cases including four posting-metadata examples on header and card paths, title matching, company-name rejection, fallback diagnostics, fail-closed skips, and Applied safeguards.');
  console.log('Browser-level DOM validation not run; these prior root misses remain unresolved pending real-DOM verification:', JSON.stringify(unresolvedRootMisses));
}

if (require.main === module) {
  if (process.env.JOB_DISCOVERY_SELF_TEST === '1') runLocalRegressionTests();
  else main().catch(e => { console.error('\nDISCOVERY STOPPED:', e.message); process.exitCode = 1; });
}

module.exports = { buildSearchPageUrl, searchKeywords, classifyLocationEligibility, extractLocationMetadata, buildLocationAuditRecord, normalizeJobTitle, jobTitlesMatch };
