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
    await page.waitForTimeout(1800);
    const captured = await page.evaluate(() => {
      const visible = e => !!e && !!e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
      const tidy = v => String(v || '').replace(/\s+/g, ' ').trim();
      const title = tidy(document.querySelector('h1')?.innerText);
      const company = tidy(document.querySelector('.job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name')?.innerText);
      const nodes = ['#job-details','.jobs-description__content','.jobs-box__html-content','[class*="jobs-description"]']
        .map(s => document.querySelector(s)).filter(visible);
      const node = nodes.sort((a,b) => tidy(b.innerText).length - tidy(a.innerText).length)[0];
      const description = tidy(node?.innerText);
      const body = document.body.innerText.slice(0, 14000);
      return {title,company,description,easyApply:/easy apply/i.test(body),
        unavailable:/no longer accepting applications|job is no longer available|this job is closed/i.test(body),
        pageUrl:location.href,descriptionLength:description.length};
    });
    if (normalize(captured.title).toLowerCase() !== normalize(job.title).toLowerCase())
      throw new Error('Job title mismatch: expected "'+job.title+'", found "'+captured.title+'".');
    const actualCompany = normalize(captured.company).toLowerCase();
    const expectedCompany = normalize(job.company).toLowerCase();
    if (actualCompany && expectedCompany && !actualCompany.includes(expectedCompany) && !expectedCompany.includes(actualCompany))
      throw new Error('Company mismatch: expected "'+job.company+'", found "'+captured.company+'".');
    if (captured.descriptionLength < 250) throw new Error('Full JD not captured ('+captured.descriptionLength+' chars).');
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
