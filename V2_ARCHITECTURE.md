# Easy Apply Manager V2 — Architecture

## Current modules
- easy-apply-state.js: atomic queue, status tracking and per-job records.
- saved-jobs-reader.js: read-only LinkedIn Jobs Tracker inventory.
- v2-job-capture.js: capture and validate a full LinkedIn job description.
- v2-cv-preparer.js: isolated per-job copy of the existing CV pipeline.
- v2-prepare-runner.js: preparation orchestration; conservative default limit is one job.

## Planned modules
1. Single-job Easy Apply worker with explicit tab ownership.
2. Screening-question classification and answers grounded in verified facts.
3. Pause/resume and recovery for interrupted applications.
4. Three-worker scheduler, enabled only after single-worker tests.
5. Terminal dashboard and audit log.
6. Automated tests for identity, state transitions, duplicates, recovery and submit safety.

## Privacy
- master_cv.txt, profile.json, .env, API keys, generated PDFs and application-session data remain local.
- Never commit candidate source data, credentials or generated artifacts.
- Reuse the existing local API configuration.
- CV reuse requires exact job ID, company, title and JD match plus a passing factual audit.

## Submission boundary
- The worker may prepare fields and stop at the final review state.
- It must never click Submit, Submit application, Send or a final confirmation control.
- No automated withdrawal or modification of submitted applications.
- CAPTCHA, OTP, login expiry, ambiguous mandatory questions and legal/demographic questions pause for the user.
- Only the user can mark a job submitted after personally submitting it.

## Commands
- npm run easy-apply:v2 -- --scan
- npm run easy-apply:v2 -- --status
- npm run easy-apply:v2 -- --prepare --limit 1
- npm test

## Maturity
Saved Jobs inventory has been tested against the user's LinkedIn Jobs Tracker.
Preparation modules are scaffolded and require local validation against Chrome, private local files and API configuration.
