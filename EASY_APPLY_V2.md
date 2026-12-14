# Easy Apply Manager V2

V2 is isolated from the existing V1 application workflow and stores its state under
`application_sessions/easy_apply_v2/`. Do not move, clean, or repurpose V1 session folders.

## First milestone: Saved Jobs inventory

1. Start the Chrome instance already used by the job agent with remote debugging enabled on port 9222.
2. Sign in to LinkedIn and open **My jobs → Saved jobs** in exactly one tab.
3. From the repository root, run:

```bash
npm run easy-apply:v2 -- --scan
npm run easy-apply:v2 -- --status
```

The scan reads visible Saved Jobs cards and updates only the local V2 queue. It does not open an application, fill a form, upload a CV, or submit anything.

## Safety and current scope

- Existing V1 scripts and `application_sessions/universal/` are not modified by V2.
- Queue records are keyed by the LinkedIn numeric job ID.
- Queue writes use a temporary file and atomic rename.
- Every queue record has `submitted: false` unless a future explicit user-confirmation workflow records a submission.
- This milestone is inventory-only. It does not yet run application workers or concurrent tabs.
- Do not enable batch processing until the single-job worker is implemented and tested with explicit tab ownership and isolated CV preparation.

## Troubleshooting

- If the scan cannot find exactly one Saved Jobs tab, leave one such tab open and rerun.
- If no cards are detected, do not alter the selectors blindly; capture the Saved Jobs DOM structure and update the reader deliberately.
- Queue data is local and separate from V1.
