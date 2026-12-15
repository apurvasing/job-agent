# Easy Apply Manager V2 — Runbook

## One-time local setup

1. Pull the feature branch only after the owner approves the current build.
2. Run `npm install`.
3. Keep `master_cv.txt`, `profile.json` and API credentials local; never commit them.
4. Install Poppler (`pdfinfo` and `pdftotext`); on macOS use `brew install poppler`.
5. Start the dedicated Chrome profile with CDP port 9222 and sign in to LinkedIn.

## Daily commands

    npm run easy-apply:v2 -- --scan
    npm run easy-apply:v2 -- --status
    npm run easy-apply:v2 -- --dashboard
    npm run easy-apply:v2 -- --report csv
    npm run easy-apply:v2 -- --batch

For a controlled one-job test:

    npm run easy-apply:v2 -- --prepare --limit 1
    npm run easy-apply:v2 -- --run-ready --limit 1

To resume an interrupted application from a matching local checkpoint:\n\n    npm run easy-apply:v2 -- --resume-job <jobId>\n\nResume is refused if the checkpoint is missing, belongs to another job, is submitted, or has already reached final review.\n\nTo inspect one application form without filling it:

    npm run easy-apply:v2 -- --inspect-form <jobId>

To inspect all pages while advancing manually, first open the matching LinkedIn job and Easy Apply modal in the dedicated Chrome profile, then run:

    npm run easy-apply:v2 -- --inspect-pages <jobId>

The inspector attaches to the existing job tab, records the current page, and waits for you to advance in LinkedIn and press Enter. It never clicks form controls. The local JSON report stores labels and field metadata only, not field values. It stops if the modal closes, the job identity changes, or the page cannot be verified.

## Batch behavior

- `--scan` inventories saved jobs by scrolling the LinkedIn Saved Jobs feed and collecting visible cards encountered along the way.
- `--batch` refreshes that inventory first, then prepares all eligible pending saved Easy Apply jobs and processes ready applications sequentially (one worker at a time).
- The worker verifies job ID, title and employer, fills only verified profile/compensation facts, uploads the tailored two-page CV with positive file/UI checks, and advances only intermediate Next/Continue/Review steps.
- Unknown mandatory fields, CAPTCHA, OTP, session expiry and ambiguous facts pause for user input. Preparation is capped at three attempts per job to prevent unbounded retry loops; resolve the issue before manually retrying.
- Each completed step and resume file identity is checkpointed locally. Interrupted jobs with a verified checkpoint are marked PAUSED and can be resumed with `--resume-job`; jobs without a checkpoint require a safe preparation retry. Jobs already handed off at final review are excluded from repeat batch runs.
- The user reviews the final page and submits manually. No final Submit, Send or confirmation control is automated.
- All commands that mutate queue state or open LinkedIn browser pages share one exclusive batch lock; a second worker is rejected. Read-only status/report commands do not acquire the lock.
- Duplicate LinkedIn job IDs are deduplicated by numeric ID. Submitted state remains immutable across later Saved Jobs refreshes.
- CV preparation fails closed if the local master CV export omits the GitHub Projects section or any of its three named projects; no hardcoded project descriptions are substituted.
- Three-tab concurrency is disabled until a live single-worker end-to-end test passes.

## Preparation acceptance criteria

- Numeric LinkedIn job ID, title and company match the queue.
- Full description is captured (at least 250 characters).
- LinkedIn detail page confirms Easy Apply and job is not unavailable.
- Tailored CV passes the existing factual audit and validator.
- PDF exists, extracts readable text and is exactly two pages.
- Result is READY_FOR_REVIEW; otherwise it is NEEDS_INPUT.

## Troubleshooting

- ECONNREFUSED 127.0.0.1:9222: start the dedicated Chrome CDP profile.
- No job tab: sign in and keep LinkedIn Jobs Tracker open.
- Job identity mismatch: stop; do not override the mismatch.
- PDF QA missing tools: install Poppler; do not bypass the two-page check.
- API key missing: load the existing local environment; never paste a key into chat or GitHub.

## Safety invariants

- V1 and `application_sessions/universal/` remain untouched.
- No final Submit / Send / confirmation control is clicked.
- Submitted application records are immutable; no automated withdrawal or modification.
- Private candidate profile, CV, credentials, generated PDFs and application-session data stay local.
