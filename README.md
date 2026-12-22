# NOVA — AI Job Search & Application Assistant

NOVA is a Node.js and Playwright project for organizing and preparing LinkedIn Easy Apply applications with job-specific identity checks, isolated CV preparation, and a human-controlled final submission step.

> **Status: active personal project / experimental.** Automated tests cover the V2 workflow, but live behavior still depends on LinkedIn's changing UI and must be validated in a dedicated browser session. NOVA is not a production recruiting platform or an unattended application bot.

## What NOVA does

- Reads the user's LinkedIn Saved Jobs view and maintains a local V2 queue keyed by numeric LinkedIn job ID.
- Checks job ID, title, employer, Easy Apply eligibility, and captured job-description evidence before preparation.
- Runs CV tailoring in an isolated per-job workspace and reuses output only when job identity, source inputs, pipeline version, and audit evidence match.
- Applies factual CV checks and PDF quality checks before a tailored CV can be used.
- Classifies screening questions conservatively: unknown mandatory, legal, and demographic questions are handed back to the candidate.
- Uses checkpoints and job-bound resume-upload evidence to support safe recovery from interrupted workflows.
- Provides CLI status, dashboard, and report commands for the local queue.

## Safety boundaries

- **Final submission is always manual.** The worker does not click final Submit, Submit application, Send, or confirmation controls.
- CAPTCHA, OTP, expired sessions, identity mismatches, and uncertain mandatory answers require candidate intervention.
- Submitted application state is immutable; the tool does not withdraw or modify submitted applications.
- V2 state and generated artifacts are isolated under `application_sessions/easy_apply_v2/`; V1 session data is kept separate.
- Personal CV/profile files, API credentials, generated PDFs, and application-session data are local-only and must not be committed.

Use NOVA only with an account and browser session you are authorized to operate, and follow the applicable website terms and policies.

## Architecture

| Area | Responsibility |
| --- | --- |
| Queue and state | Saved-job inventory, identity-bound records, atomic state updates, retry limits, audit events |
| Job capture | Job ID, title, employer, Easy Apply and full-description verification |
| CV pipeline | Per-job workspace, tailored CV, factual audit, validation and PDF QA |
| Question policy | Conservative classification and candidate handoff for uncertain or sensitive questions |
| Application worker | Form detection, verified-field handling, resume upload verification and step checkpoints |
| Runner and locking | Sequential job processing, live identity checks, tab selection and exclusive mutation lock |
| Inspection and reporting | Read-only form inspection, local dashboard and sanitized queue reports |

More detail:
- [Architecture](V2_ARCHITECTURE.md)
- [Operational runbook](V2_RUNBOOK.md)
- [V2 overview and safety notes](EASY_APPLY_V2.md)

## Requirements

- Node.js 22 (the CI workflow uses Node 22).
- npm.
- Google Chrome or Chromium with a dedicated remote-debugging profile.
- A locally maintained `master_cv.txt` and `profile.json` for CV preparation.
- `OPENAI_API_KEY` supplied through your local environment/configuration for the CV pipeline.
- Poppler utilities (`pdfinfo` and `pdftotext`) for PDF quality checks.

Do not put personal source files or API keys in this repository.

## Local setup

1. Clone the repository and check out the V2 branch:

   ```bash
   git clone https://github.com/apurvasing/nova-ai-job-assistant.git
   cd nova-ai-job-assistant
   git checkout feature/easy-apply-manager-v2
   npm ci
   npx playwright install chromium
   ```

2. Install Poppler. On macOS:

   ```bash
   brew install poppler
   ```

3. Keep `master_cv.txt`, `profile.json`, and API credentials in the local project workspace only. Configure `OPENAI_API_KEY` in your shell or existing local environment manager; never commit it.

4. Start a dedicated Chrome profile with remote debugging on port `9222`, sign in to LinkedIn, and open the Saved Jobs tracker. The default CDP endpoint is `http://127.0.0.1:9222`; override it with `JOB_AGENT_CDP` if needed.

## Common commands

```bash
# Run automated tests
npm test

# Run V2 syntax checks
npm run check:v2

# Scan the visible Saved Jobs inventory
npm run easy-apply:v2 -- --scan

# Inspect local queue status / dashboard
npm run easy-apply:v2 -- --status
npm run easy-apply:v2 -- --dashboard

# Prepare one eligible job (does not open an application form)
npm run easy-apply:v2 -- --prepare --limit 1

# Process one job already marked ready; stops before final submission
npm run easy-apply:v2 -- --run-ready --limit 1

# Export local queue reports
npm run easy-apply:v2 -- --report csv
npm run easy-apply:v2 -- --report events
```

See [V2_RUNBOOK.md](V2_RUNBOOK.md) for recovery, inspection, and troubleshooting commands.

## Tests and validation

The V2 suite uses Node's built-in test runner and Playwright DOM fixtures:

```bash
npm test
npm run check:v2
```

The latest locally reported test run passed **102 tests**. Automated tests do not prove that LinkedIn's live UI will behave identically; perform a controlled, single-job validation in the dedicated browser profile before relying on a workflow. Multi-tab concurrency is intentionally not enabled.

## Repository layout

- `easy-apply-*.js`, `v2-*.js`: V2 queue, capture, preparation, worker, runner, inspection and reporting modules.
- `linkedin-easy-apply-shared.js`: shared LinkedIn DOM and interaction helpers.
- `tests/v2/`: deterministic tests for state, identity, recovery, upload verification, question policy and submission safety.
- `EASY_APPLY_V2.md`, `V2_ARCHITECTURE.md`, `V2_RUNBOOK.md`: detailed project documentation.

## License

See `LICENSE` if present. Until a license is explicitly added, do not assume this project grants permission to reuse or redistribute the code.
