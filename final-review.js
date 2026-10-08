'use strict';
// Produces a conservative job-specific terminal review. Never submits an application.
const fs = require('fs');
const path = require('path');
const { loadJobContext } = require('./job-context');
function reviewData(context, tailored = null) {
  const score = Number(tailored?.atsAlignmentScore);
  const ats = Number.isInteger(score) && score >= 0 && score <= 100 ? score : null;
  const unresolved = Array.isArray(context.unresolved) ? context.unresolved : [];
  const answers = Array.isArray(context.screeningAnswers) ? context.screeningAnswers : [];
  const corrections = Array.isArray(context.corrections) ? context.corrections : [];
  const upload = context.upload || { status: 'NOT_UPLOADED' };
  const validation = context.validation || { status: 'PENDING' };
  const ready = validation.status === 'PASS' && upload.status === 'VERIFIED' && unresolved.length === 0;
  return {
    job: { id: context.id, company: context.company, title: context.title, sourceUrl: context.sourceUrl, portalUrl: context.portalUrl },
    ats: { estimatedScore: ats, actualEmployerAtsScore: null, method: 'LLM-estimated JD-to-tailored-CV alignment; not an employer ATS score. Review gaps and evidence manually.' },
    screeningAnswers: answers.map(a => ({ question: a.question, answer: a.answer, provenance: a.provenance || 'UNVERIFIED', confidence: a.confidence || 'UNVERIFIED' })),
    parserCorrections: corrections, upload, validation, unresolved,
    status: ready ? 'READY_FOR_MANUAL_REVIEW_NOT_SUBMITTED' : 'INCOMPLETE_NOT_SUBMITTED',
    submitted: false
  };
}
function writeReview(contextId, tailored = null) {
  const context = loadJobContext(contextId);
  const report = reviewData(context, tailored);
  const dir = path.join(__dirname, 'reports');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = path.join(dir, context.id + '-final-review.json');
  fs.writeFileSync(target, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  console.log('\n=== FINAL APPLICATION REVIEW — NEVER SUBMITTED ===');
  console.log('Job:', report.job.company, '|', report.job.title);
  console.log('Source:', report.job.sourceUrl);
  console.log('Portal:', report.job.portalUrl || 'Not linked');
  console.log('ATS/JD match estimate:', report.ats.estimatedScore == null ? 'Unavailable' : report.ats.estimatedScore + '%', '(NOT employer ATS)');
  console.log('Screening answers:');
  if (!report.screeningAnswers.length) console.log('  None recorded');
  for (const a of report.screeningAnswers) console.log('  Q:', a.question, '\n  A:', a.answer, '\n  Evidence:', a.provenance, '| Confidence:', a.confidence);
  console.log('Parser corrections:', report.parserCorrections.length ? JSON.stringify(report.parserCorrections) : 'None recorded');
  console.log('CV upload:', report.upload.status || 'NOT_UPLOADED', '|', report.upload.filename || 'No verified file');
  console.log('Validation:', report.validation.status || 'PENDING');
  console.log('Unresolved:', report.unresolved.length ? JSON.stringify(report.unresolved) : 'None recorded');
  console.log('STATUS:', report.status);
  console.log('STOPPED BEFORE FINAL SUBMISSION. NO SUBMIT ACTION WAS TAKEN.');
  console.log('Report:', target);
  return report;
}
if (require.main === module) {
  const id = process.argv[2];
  if (!id) { console.error('Usage: node final-review.js <job-context-id>'); process.exitCode = 1; }
  else {
    let tailored = null;
    try { tailored = JSON.parse(fs.readFileSync(path.join(__dirname, 'tailored_cv.json'), 'utf8')); } catch {}
    try { writeReview(id, tailored); } catch (e) { console.error(e.message); process.exitCode = 1; }
  }
}
module.exports = { reviewData, writeReview };
