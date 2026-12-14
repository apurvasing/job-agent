# Easy Apply Manager V2 — Runbook

## One-time local setup

1. Pull the feature branch.
2. Run npm install.
3. Keep master_cv.txt, profile.json and API credentials in the local repository only.
4. Ensure pdfinfo and pdftotext are installed (macOS: install Poppler with Homebrew).
5. Start the dedicated Chrome profile with CDP port 9222 and sign in to LinkedIn.

## Daily commands

    npm run easy-apply:v2 -- --scan
    npm run easy-apply:v2 -- --status
    npm run easy-apply:v2 -- --batch\n\nTo prepare and run a single job for a controlled test, use `--prepare --limit 1` followed by `--run-ready --limit 1`.\n    npm run easy-apply:v2 -- --run-ready --limit 1

`--run-ready` is the first V2 worker integration. It opens each READY_FOR_REVIEW job, verifies the live job identity, fills only verified profile/compensation facts, uploads the job-specific two-page CV with positive file/UI checks, and advances only intermediate Next/Continue/Review steps. It pauses for unknown mandatory fields and stops at the final review screen. The batch command processes the pending queue sequentially (one worker at a time); final-review handoffs are checkpointed and excluded from repeat batch runs. Do not use it until `--scan` and `--prepare` have been locally validated. It has not yet passed a live end-to-end acceptance run.\n\nTo inspect one application form without filling it:

    npm run easy-apply:v2 -- --inspect-form 4461328533

The form inspector opens the selected job's Easy Apply modal and reports visible controls.
It does not fill fields, upload a CV, advance the form or submit.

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

- V1 remains untouched.
- No final Submit / Send / confirmation control is clicked.
- No submitted application is withdrawn or modified.
- Unknown mandatory facts, CAPTCHA, OTP and session expiry pause for the user.
- Three-tab concurrency remains disabled pending end-to-end single-worker validation.\n- Never click Submit, Submit application, Send or final confirmation manually through automation; the user reviews and submits.
