# Easy Apply Manager V2

V2 is isolated from V1. All state and generated files belong under
application_sessions/easy_apply_v2/. Do not move, clean or repurpose V1 session folders.

## Commands

Start Chrome with remote debugging on port 9222, sign in to LinkedIn and open
https://www.linkedin.com/jobs-tracker/ in that Chrome profile.

    npm run easy-apply:v2 -- --scan
    npm run easy-apply:v2 -- --status
    npm run easy-apply:v2 -- --dashboard
    npm run easy-apply:v2 -- --report csv
npm run easy-apply:v2 -- --report events
    npm run easy-apply:v2 -- --prepare --limit 1

The scan reads visible Saved Jobs cards and updates only the V2 local queue.
Preparation opens each selected job detail page to capture and verify its JD,
then runs the existing CV scripts in an isolated per-job V2 directory.

## Local prerequisites

- master_cv.txt and profile.json must exist locally in the repository root.
- OPENAI_API_KEY must be available to the Node process using the existing local configuration.
- node_modules must be installed.
- Chrome must be available through JOB_AGENT_CDP (default http://127.0.0.1:9222).

Private source files, API keys, generated PDFs and application-session data must never be committed.

## Safety

- No V1 source files or application_sessions/universal/ data are changed.
- Queue records use LinkedIn numeric job IDs and atomic queue writes.
- JD capture validates job title, company, Easy Apply status and a minimum description length.
- CV generation requires a passing factual audit.
- The preparation command does not open an application form, fill fields or submit an application.
- CAPTCHA, OTP, ambiguous mandatory facts and session expiry require user input.
- The V2 application worker may fill only verified facts, upload the audited CV, and advance intermediate steps; it stops before final Submit/Send/confirmation controls.
- Sensitive legal/demographic and unknown mandatory screening questions require candidate input.
- Application checkpoints and resume-upload proof are stored per job in the local V2 workspace.
- No automated withdrawal or modification of submitted applications.
- Three-tab concurrency remains disabled until the single-worker flow is tested.

## Development and release status

The feature branch includes queue/state management, Saved Jobs scanning, JD capture,
isolated CV tailoring and audit, PDF QA, guarded Easy Apply worker, form inspection,
question classification, sequential processing, checkpoints, recovery, an operational CLI dashboard,
CSV/JSON queue reports and a privacy-safe event audit export and CI tests.

The remaining release gate is live integration validation in the user's dedicated Chrome
session. The local queue is not assumed to be synchronized with GitHub changes; reconcile
it during the Codex integration phase. Do not enable multi-tab concurrency until a
single-job end-to-end test passes.
