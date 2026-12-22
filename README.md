# NOVA — AI-Powered Job Search & Application Assistant

**Created by Apurva Singh**  
Product Management · AI Automation · Browser Workflows


**Discover better-fit roles. Match your experience to job requirements. Tailor your CV. Prepare applications at scale—with the candidate in control.**

⭐ **If you find NOVA useful, please give the repository a star on GitHub!** It helps the project gain visibility and motivates further development.

NOVA is a personal job-search automation platform built with Node.js, Playwright and OpenAI. It brings job discovery, profile-based matching, job saving, ATS-oriented CV tailoring and multi-job LinkedIn Easy Apply preparation into one workflow.

> **Project status: active personal project / experimental.** NOVA includes working automation modules and automated V2 tests. Live website behavior can change and must be validated in a dedicated browser session. It is not a production recruiting platform or an unattended application-submission bot.

## Product capabilities

### 1. Job discovery, matching and recommendations
- Searches LinkedIn job results across configured role keywords.
- Evaluates job listings against a product-management profile, including role, domain, skills and leadership signals.
- Applies a configurable match threshold to prioritize relevant opportunities.
- Checks location and work-eligibility signals and marks unclear cases for review rather than assuming eligibility.
- Saves qualifying jobs directly to the LinkedIn Saved Jobs list; discovery does not open or submit applications.

### 2. Saved-job management
- Reads the LinkedIn Saved Jobs inventory and organizes opportunities in a local queue.
- Uses the LinkedIn job ID as a stable identity key.
- Tracks job title, employer, Easy Apply eligibility and captured job-description evidence.
- Detects identity mismatches and avoids preparing a CV against the wrong job.
- Provides queue status, dashboard and report commands.

### 3. AI-assisted CV tailoring
- Uses the master CV and job description to create a role-specific CV.
- Aligns the headline, profile, skills and relevant experience with the target role.
- Prioritizes supported experience and keywords; does not invent qualifications or experience to satisfy a job description.
- Keeps each job's preparation artifacts isolated so outputs are not accidentally reused across different roles.

### 4. ATS-oriented job matching and scoring
- Estimates factual job-description-to-CV alignment and returns an ATS alignment score.
- Separates mandatory requirements from preferred requirements and identifies gaps.
- Evaluates requirements in the context of the actual target role instead of penalizing a product candidate for unrelated hands-on engineering expectations.
- Treats the score as an internal guidance signal—not a guarantee of passing an employer's ATS or getting an interview.

### 5. CV validation and PDF generation
- Runs factual and experience-integrity checks on tailored CV content.
- Checks generated PDF quality before the document can be used in the application workflow.
- Blocks PDF generation when the factual audit has not passed.
- Keeps internal scoring and audit notes out of the candidate-facing CV.

### 6. Multi-job Easy Apply preparation
- Supports queue-based preparation and sequential processing of multiple eligible jobs.
- Uses job-bound state, checkpoints, retry limits and resume-upload verification to recover safely from interrupted workflows.
- Inspects application forms and verifies supported fields before progressing.
- Uses conservative screening-question handling: uncertain, legal, demographic or unsupported mandatory questions are handed back to the candidate.
- Maintains separate V2 state so the newer workflow does not overwrite V1 session data.

## End-to-end workflow

```text
LinkedIn job discovery
        |
        v
Profile-based job matching
        |
        v
Save relevant jobs to LinkedIn
        |
        v
Read and verify Saved Jobs
        |
        v
Capture job description and identity
        |
        v
AI-assisted CV tailoring + ATS alignment
        |
        v
Factual audit + PDF quality checks
        |
        v
Queue multiple eligible applications
        |
        v
Inspect form, verify fields and upload CV
        |
        v
Candidate review and manual submission
```

## Safety and candidate control

- **Final application submission is always manual.** NOVA does not click final Submit, Submit application, Send or confirmation controls.
- CAPTCHA, OTP, expired sessions, identity mismatches and uncertain mandatory answers require candidate intervention.
- The tool does not bypass access controls or attempt to answer unknown sensitive questions.
- Submitted application state is treated as immutable; NOVA does not withdraw or modify submitted applications.
- Personal CV/profile files, API credentials, generated PDFs and application-session data must remain local and must not be committed.
- Use NOVA only with an account and browser session you are authorized to operate, and follow the applicable website terms and policies.

## Architecture

| Component | Responsibility |
| --- | --- |
| LinkedIn discovery | Search-result discovery, profile-based matching, eligibility signals and job saving |
| Saved-job reader | Reads and parses the Saved Jobs inventory |
| Job capture | Verifies job ID, title, employer, Easy Apply eligibility and description |
| CV tailoring | AI-assisted role-specific CV content and ATS alignment estimate |
| CV integrity and audit | Factual checks, experience validation and unsupported-claim detection |
| PDF quality | Validates the generated resume document |
| Queue and state | Job-bound records, atomic updates, retries and audit events |
| Easy Apply worker | Form inspection, supported field handling and resume upload verification |
| Runner and locking | Sequential batch execution, checkpoints and exclusive mutation lock |
| Dashboard and reports | Local queue visibility and report exports |

Detailed technical documentation:
- [V2 Architecture](V2_ARCHITECTURE.md)
- [V2 Runbook](V2_RUNBOOK.md)
- [Easy Apply V2 design and safety notes](EASY_APPLY_V2.md)

## Technology stack

- **Runtime:** Node.js (CommonJS)
- **Browser automation:** Playwright
- **AI integration:** OpenAI API
- **Testing:** Node.js built-in test runner and Playwright DOM fixtures
- **Document pipeline:** HTML-to-PDF via Playwright, with Poppler utilities for PDF inspection

## Requirements

- Node.js 22 and npm.
- Google Chrome or Chromium.
- A dedicated Chrome profile with remote debugging enabled.
- A local `master_cv.txt` and `profile.json` for CV preparation.
- `OPENAI_API_KEY` configured locally for AI-assisted CV preparation.
- Poppler utilities (`pdfinfo` and `pdftotext`) for PDF quality checks.

Never commit personal source files, API keys, generated CVs or application-session data.

## Getting started

```bash
git clone https://github.com/apurvasing/nova-ai-job-assistant.git
cd nova-ai-job-assistant
npm ci
npx playwright install chromium
```

On macOS, install Poppler with:

```bash
brew install poppler
```

Keep `master_cv.txt`, `profile.json` and API credentials in the local project workspace only. Configure `OPENAI_API_KEY` through your shell or local environment manager.

Start a dedicated Chrome profile with remote debugging. The V2 workflow defaults to `http://127.0.0.1:9222`; override it with `JOB_AGENT_CDP` when needed. Sign in to LinkedIn in that profile before running browser workflows.

## Common commands

```bash
# Discover and save relevant LinkedIn jobs
npm run discover

# Run V2 automated tests
npm test

# Run V2 syntax checks
npm run check:v2

# Scan the visible Saved Jobs inventory
npm run easy-apply:v2 -- --scan

# Inspect queue status and dashboard
npm run easy-apply:v2 -- --status
npm run easy-apply:v2 -- --dashboard

# Prepare one eligible job
npm run easy-apply:v2 -- --prepare --limit 1

# Process jobs already marked ready (sequentially; stops before final submission)
npm run easy-apply:v2 -- --run-ready --limit 1

# Export local queue reports
npm run easy-apply:v2 -- --report csv
npm run easy-apply:v2 -- --report events
```

Discovery supports configuration through environment variables such as `JOB_MATCH_THRESHOLD`, `JOB_DISCOVERY_LIMIT` and `JOB_DISCOVERY_TARGET_SAVES`. See the source and runbook for the current options and recovery procedures.

## Testing and validation

The V2 test suite uses Node's built-in test runner:

```bash
npm test
npm run check:v2
```

The latest locally reported test run passed **102 tests**. Automated tests validate deterministic workflow behavior; they do not guarantee that LinkedIn's live UI will behave identically. Validate changes with a controlled, single-job run in the dedicated browser profile before processing a larger queue. Multi-tab concurrency is intentionally disabled.

## Repository structure

- `linkedin-discover.js`: job discovery, profile-based matching and saving.
- `saved-jobs-reader.js`, `saved-jobs-parser.js`: saved-job inventory.
- `tailor-cv.js`, `generate-cv.js`, `audit-cv.js`, `validate-cv.js`: CV tailoring, generation and validation.
- `easy-apply-v2.js`, `v2-*.js`: V2 queue, capture, preparation, worker, runner, inspection and reporting.
- `tests/v2/`: tests for state, identity, recovery, upload verification, question policy and submission safety.
- `EASY_APPLY_V2.md`, `V2_ARCHITECTURE.md`, `V2_RUNBOOK.md`: detailed documentation.

## Limitations

- LinkedIn UI changes may require selector and workflow updates.
- Job matching and ATS alignment are estimates based on available profile and job-description evidence; they are not employer ATS results.
- Location and work-eligibility signals may be incomplete and require candidate verification.
- Live end-to-end behavior must be validated in the user's own authorized browser session.
- Final application submission remains a deliberate human action.

## License

No explicit open-source license is currently declared. Unless a license is added, the repository does not grant permission to reuse or redistribute the code.
