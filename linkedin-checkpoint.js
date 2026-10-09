'use strict';
// Job-scoped LinkedIn Easy Apply checkpoints. These record progress only;
// never store form answers, approval, or evidence of a live CV upload.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = path.join(__dirname, 'application_sessions');
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const norm = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function identify(job, pdfPath) {
  const id = (String(job?.url || '').match(/\/jobs\/view\/(\d+)/) ||
    String(job?.url || '').match(/[?&]currentJobId=(\d+)/) || [])[1];
  if (!id || !/^\d{6,20}$/.test(id) || !norm(job.title) || !norm(job.company)) {
    throw new Error('Cannot checkpoint: invalid LinkedIn job identity.');
  }
  if (!pdfPath || !fs.existsSync(pdfPath)) {
    throw new Error('Cannot checkpoint: verified job CV file missing.');
  }
  const fingerprint = sha256([
    id, norm(job.title), norm(job.company), sha256(fs.readFileSync(pdfPath))
  ].join('|'));
  return { jobId: id, title: job.title, company: job.company, fingerprint };
}

function checkpointFile(jobId) {
  if (!/^\d{6,20}$/.test(jobId)) throw new Error('Invalid LinkedIn job ID.');
  return path.join(DIR, 'linkedin-' + jobId + '.checkpoint.json');
}

function loadCheckpoint(job, pdfPath) {
  const expected = identify(job, pdfPath);
  const filename = checkpointFile(expected.jobId);
  if (!fs.existsSync(filename)) return { checkpoint: null, mismatch: null, filename };
  const saved = JSON.parse(fs.readFileSync(filename, 'utf8'));
  if (saved.version !== 1 || saved.submitted !== false ||
      saved.jobId !== expected.jobId || saved.fingerprint !== expected.fingerprint ||
      norm(saved.company) !== norm(expected.company) ||
      norm(saved.title) !== norm(expected.title)) {
    return { checkpoint: null, mismatch: 'Stored progress belongs to a different CV/job version; ignoring it.', filename };
  }
  return { checkpoint: saved, mismatch: null, filename };
}

function validateProgress(live) {
  const step = Number(live?.step);
  const total = Number(live?.total);
  if (!Number.isSafeInteger(step) || !Number.isSafeInteger(total) ||
      step < 1 || total < 1 || total > 20 || step > total) {
    throw new Error('Cannot checkpoint: LinkedIn live step/total not verified.');
  }
  return { step, total };
}

function saveCheckpoint(job, pdfPath, live, status = 'IN_PROGRESS', note = '') {
  const expected = identify(job, pdfPath);
  const progress = validateProgress(live);
  const previous = loadCheckpoint(job, pdfPath).checkpoint;
  const allowed = new Set(['IN_PROGRESS', 'NEEDS_HUMAN_REVIEW', 'NEEDS_RESUME_VERIFICATION',
    'AT_REVIEW_NOT_SUBMITTED', 'NAVIGATION_UNVERIFIED']);
  if (!allowed.has(status)) throw new Error('Unsafe checkpoint status.');
  const record = {
    version: 1, jobId: expected.jobId, title: expected.title,
    company: expected.company, fingerprint: expected.fingerprint,
    step: progress.step, total: progress.total,
    furthestStep: Math.max(previous?.furthestStep || 1, progress.step),
    status, note: String(note || '').slice(0, 200),
    updatedAt: new Date().toISOString(),
    submitted: false
  };
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const filename = checkpointFile(expected.jobId);
  const temp = filename + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(temp, filename);
  return { record, filename };
}

module.exports = { identify, loadCheckpoint, saveCheckpoint, validateProgress };
