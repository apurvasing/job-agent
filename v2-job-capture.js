'use strict';
const { chromium } = require('playwright');
const CDP = process.env.JOB_AGENT_CDP || 'http://127.0.0.1:9222';
const normalize = value => String(value || '').replace(/\s+/g, ' ').trim();

async function captureLinkedInJob(job) {
  if (!/^\d{6,20}$/.test(String(job.jobId || ''))) throw new Error('Verified LinkedIn job ID required.');
  const browser = await chromium.connectOverCDP(CDP);
  let page;
  try {
    const contexts = browser.contexts();
    if (!contexts.length) throw new Error('No Chrome browser context is available.');
    page = await contexts[0].newPage();
    const url = 'https://www.linkedin.com/jobs/view/' + encodeURIComponent(job.jobId) + '/';
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    // LinkedIn hydrates the job card after DOMContentLoaded; do not sample the page too early.
    await page.waitForFunction(() => {
      const selectors = ['h1','[class*="job-title"]','[data-test-job-title]'];
      return selectors.some(selector => [...document.querySelectorAll(selector)].some(el =>
        el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && (el.innerText || el.textContent || '').trim()
      ));
    }, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(700);
    const captured = await page.evaluate((expectedCompanyName) => {
      const visible = e => !!e && !!e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
      const tidy = v => String(v || '').replace(/\s+/g, ' ').trim();
      const titleSelectors = ['h1','[class*="job-title"]','[data-test-job-title]'];
      const titleNodes = titleSelectors.flatMap(selector => [...document.querySelectorAll(selector)]).filter(visible);
      let title = tidy(titleNodes.map(el => el.innerText || el.textContent).find(Boolean) || '');
      // LinkedIn sometimes omits the visible heading but retains the verified title in <title>.
      const pageTitleParts = tidy(document.title).split(/\s+\|\s+/);
      if (!title && pageTitleParts.length >= 2 && /linkedin/i.test(pageTitleParts[pageTitleParts.length - 1])) {
        const titleCandidate = pageTitleParts[0];
        const companyCandidate = pageTitleParts[1];
        const compact = value => tidy(value).toLowerCase().replace(/[^a-z0-9]/g, '');
        const expectedCompany = compact(expectedCompanyName);
        const pageCompany = compact(companyCandidate);
        if (titleCandidate && pageCompany && expectedCompany &&
            (pageCompany.includes(expectedCompany) || expectedCompany.includes(pageCompany))) title = titleCandidate;
      }
      const companyNode = document.querySelector('.job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name, [class*="company-name"]');
      const company = tidy(companyNode?.innerText || (pageTitleParts.length >= 2 ? pageTitleParts[1] : ''));
      const nodes = ['#job-details','.jobs-description__content','.jobs-box__html-content','[class*="jobs-description"]']
        .map(s => document.querySelector(s)).filter(visible);
      const node = nodes.sort((a,b) => tidy(b.innerText).length - tidy(a.innerText).length)[0];
      const description = tidy(node?.innerText || [...document.querySelectorAll('main, [role=main]')].filter(visible).map(el=>el.innerText).sort((a,b)=>b.length-a.length)[0] || '');
      const body = document.body?.innerText?.slice(0, 1800) || '';
      return {title,company,description,easyApply:/easy apply/i.test(document.body?.innerText || ''),
        unavailable:/no longer accepting applications|job is no longer available|this job is closed/i.test(body),
        pageUrl:location.href,pageTitle:document.title,bodyExcerpt:body,descriptionLength:description.length,
        titleCandidates:titleNodes.map(el=>tidy(el.innerText||el.textContent)).filter(Boolean).slice(0,8)};
    }, job.company);
    if (!captured.title) {
      throw new Error('LinkedIn job title did not load. ' +
        'Page title: "'+captured.pageTitle+'"; URL: '+captured.pageUrl+
        '; visible title candidates: '+JSON.stringify(captured.titleCandidates)+
        '; page excerpt: '+captured.bodyExcerpt.slice(0,700));
    }
    if (normalize(captured.title).toLowerCase() !== normalize(job.title).toLowerCase())
      throw new Error('Job title mismatch: expected "'+job.title+'", found "'+captured.title+'". URL: '+captured.pageUrl);
    const actualCompany = normalize(captured.company).toLowerCase();
    const expectedCompany = normalize(job.company).toLowerCase();
    if (actualCompany && expectedCompany && !actualCompany.includes(expectedCompany) && !expectedCompany.includes(actualCompany))
      throw new Error('Company mismatch: expected "'+job.company+'", found "'+captured.company+'".');
    if (captured.descriptionLength < 250) throw new Error('Full JD not captured ('+captured.descriptionLength+' chars). Page title: "'+captured.pageTitle+'"; visible main content length: '+captured.bodyExcerpt.length+'.');
    if (!captured.easyApply) throw new Error('Job detail page does not confirm Easy Apply.');
    if (captured.unavailable) throw new Error('LinkedIn indicates this job is unavailable.');
    return {jobId:String(job.jobId),title:captured.title,company:captured.company||job.company,
      sourceUrl:url,jobDescription:captured.description,capturedAt:new Date().toISOString(),
      descriptionLength:captured.descriptionLength};
  } finally {
    if (page && !page.isClosed()) await page.close().catch(()=>{});
    await browser.close().catch(()=>{});
  }
}
module.exports = { captureLinkedInJob };
