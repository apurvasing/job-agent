'use strict';

function parseSavedJobCard({jobId, titleText, accessibleTitle, companyText, url, easyApply, expired, alreadyApplied}) {
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const title = clean(accessibleTitle || titleText).replace(/\s*\(Verified job\)\s*$/i, '').trim();
  const company = clean(companyText).split(' · ')[0].trim();
  if (!/^\d{6,20}$/.test(String(jobId || ''))) throw new Error('Invalid LinkedIn job ID in Saved Jobs card.');
  if (!title || !company) throw new Error('Saved Jobs card is missing a reliable job title or employer.');
  return {
    jobId: String(jobId), title, company,
    url: String(url || 'https://www.linkedin.com/jobs/view/' + jobId + '/'),
    easyApply: easyApply === true,
    expired: expired === true,
    alreadyApplied: alreadyApplied === true
  };
}

module.exports = { parseSavedJobCard };
