'use strict';
// v13 job-identity persistence. No external application is submitted here.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, 'application_sessions');
const clean = v => String(v ?? '').trim();
const hash = v => crypto.createHash('sha256').update(String(v)).digest('hex');
function createJobContext(job) {
  for (const key of ['source', 'sourceUrl', 'company', 'title', 'description']) {
    if (!clean(job[key])) throw new Error('Missing required job context: ' + key);
  }
  if (clean(job.description).length < 100) throw new Error('JD too short; cannot safely bind application.');
  const sourceUrl = new URL(job.sourceUrl);
  if (!['https:', 'http:'].includes(sourceUrl.protocol)) throw new Error('Invalid job source URL');
  const id = hash([clean(job.source).toLowerCase(), sourceUrl.href, clean(job.company).toLowerCase(), clean(job.title).toLowerCase()].join('|')).slice(0, 20);
  return Object.freeze({
    version: 13, id, source: clean(job.source), sourceUrl: sourceUrl.href,
    sourceJobId: clean(job.sourceJobId || ''),
    company: clean(job.company), title: clean(job.title),
    description: clean(job.description), jdSha256: hash(clean(job.description)),
    capturedAt: new Date().toISOString(), status: 'JD_CAPTURED',
    portalUrl: null, portalTabUrl: null, screeningAnswers: [], corrections: [],
    upload: { status: 'NOT_UPLOADED' }, validation: { status: 'PENDING' },
    submitted: false
  });
}
function fileFor(id) {
  if (!/^[a-f0-9]{20}$/.test(id)) throw new Error('Invalid job context ID');
  return path.join(ROOT, id + '.json');
}
function saveJobContext(context) {
  if (context.submitted !== false) throw new Error('Submission state cannot be asserted by this agent');
  const target = fileFor(context.id);
  fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 });
  const tmp = target + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(context, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, target);
  return target;
}
function loadJobContext(id) {
  const data = JSON.parse(fs.readFileSync(fileFor(id), 'utf8'));
  if (data.id !== id || hash(data.description) !== data.jdSha256 || data.submitted !== false)
    throw new Error('Saved job context failed integrity checks');
  return data;
}
function bindPortal(context, portalUrl) {
  const url = new URL(portalUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid portal URL');
  if (context.submitted !== false) throw new Error('Unsafe submission state');
  return { ...context, portalUrl: url.href, portalTabUrl: url.href, status: 'PORTAL_OPENED' };
}
function assertJobIdentity(context, expected) {
  if (context.submitted !== false || context.jdSha256 !== hash(context.description))
    throw new Error('Job context integrity failure');
  for (const key of ['id', 'company', 'title']) {
    if (expected[key] != null && clean(expected[key]).toLowerCase() !== clean(context[key]).toLowerCase())
      throw new Error('Job identity mismatch: ' + key);
  }
  return true;
}
module.exports = { createJobContext, saveJobContext, loadJobContext, bindPortal, assertJobIdentity };
