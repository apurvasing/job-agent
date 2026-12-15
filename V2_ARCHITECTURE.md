# Easy Apply Manager V2 — Architecture

## Implemented modules
- `easy-apply-state.js`: versioned queue, atomic writes, immutable submitted state, retry and identity recovery.
- `saved-jobs-reader.js` / `saved-jobs-parser.js`: read-only Saved Jobs inventory with completeness signal.
- `v2-job-capture.js`: job-ID-bound title, employer, Easy Apply and full-description verification.
- `v2-cv-preparer.js`: isolated per-job CV pipeline, cache identity and master/profile hash invalidation.
- `tailor-cv.js`, `audit-cv.js`, `validate-cv.js`, `generate-cv.js`: tailored CV generation, factual audit, structural validation and PDF output.
- `v2-pdf-quality.js`: two-page PDF, text extraction and placeholder checks.
- `v2-prepare-runner.js`: serialized preparation queue; does not open application forms.
- `v2-question-policy.js`: deterministic screening-question classification; sensitive legal/demographic and unknown mandatory questions require candidate input.
- `v2-easy-apply-worker.js`: guarded application modal detection, verified profile facts, CV upload proof, step checkpoints and manual handoff.
- `v2-application-runner.js`: sequential job-bound worker with live identity checks and final-review checkpoint.
- `v2-form-inspector.js` / `v2-form-inspection-session.js`: read-only, manually advanced multi-page inspection with local metadata-only reports.
- `v2-batch-lock.js`: exclusive lock for mutating CLI workflows.

## Remaining release work
- Validate LinkedIn DOM behavior and form coverage in the user's dedicated Chrome session.
- Add broader deterministic DOM fixtures for dynamic form controls and resume upload variants.
- Add durable operator-facing dashboard and richer audit export.
- Consider parallel workers only after sequential live validation and isolation tests.
- Run final local integration/debugging in Codex after the GitHub implementation pass.

## Privacy
- `master_cv.txt`, `profile.json`, `.env`, API keys, generated PDFs and application-session data remain local.
- Never commit candidate source data, credentials or generated artifacts.
- CV reuse requires exact job ID, company, title, JD, pipeline version and master/profile hash match plus a passing audit.

## Submission and handoff boundary
- The worker may prepare fields and stop at the final review state; final submission is always manual.
- It must never click Submit, Submit application, Send or final confirmation controls.
- Submitted application records are immutable; no automated withdrawal or modification.
- CAPTCHA, OTP, login expiry, legal/demographic questions and unknown mandatory answers pause for the candidate.
- A question is auto-filled only when a verified profile fact or explicit confirmed screening fact matches it.

## Commands
- `npm run easy-apply:v2 -- --scan`
- `npm run easy-apply:v2 -- --status`
- `npm run easy-apply:v2 -- --prepare --limit 1`
- `npm run easy-apply:v2 -- --inspect-form <jobId>`
- `npm run easy-apply:v2 -- --run-ready --limit 1`
- `npm test`
- `npm run check:v2`

## Validation status
Automated tests cover queue identity, recovery, retry, scan preservation, submit safety, worker checkpoints and screening-question policy. Live LinkedIn integration remains a Codex/local-session validation gate, not something CI can establish.
