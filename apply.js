const { chromium } = require("playwright");
const fs = require("fs");
const crypto = require("crypto");
const readline = require("readline/promises");
const { stdin, stdout } = require("process");
const ANSWERS_FILE = "screening_answers.json";
const { loadCheckpoint, saveCheckpoint, validateProgress } = require("./linkedin-checkpoint");
function questionKey(s) { return String(s).toLowerCase().replace(/\*/g, "").replace(/\s+/g, " ").trim().replace(/[?.!]+$/, ""); }
function loadAnswers() {
  if (!fs.existsSync(ANSWERS_FILE)) return {};
  const data = JSON.parse(fs.readFileSync(ANSWERS_FILE, "utf8"));
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid screening_answers.json");
  return data;
}
const savedAnswers = loadAnswers();
function saveAnswer(question, value, type) {
  savedAnswers[questionKey(question)] = { question, value: String(value), type };
  const tmp = ANSWERS_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(savedAnswers, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, ANSWERS_FILE);
}
async function promptHuman(question, options = null) {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    console.log("\n=== HUMAN SCREENING ANSWER ===");
    console.log("Question:", question);
    if (options) console.log("Available choices:", options.join(" | "));
    const value = (await rl.question("Your answer (blank to stop): ")).trim();
    if (!value) return null;
    const remember = (await rl.question("Save for future applications? (Y/n): ")).trim().toLowerCase();
    return { value, remember: remember !== "n" };
  } finally { rl.close(); }
}

function getTailoredResumePath() {
  const fs = require("fs");
  const path = require("path");

  if (!fs.existsSync("current_job.json")) {
    throw new Error("current_job.json not found");
  }

  if (!fs.existsSync("cv_audit.json")) {
    throw new Error("cv_audit.json not found");
  }

  const job = JSON.parse(
    fs.readFileSync("current_job.json", "utf8")
  );

  const audit = JSON.parse(
    fs.readFileSync("cv_audit.json", "utf8")
  );

  // Never upload a CV that failed factual audit.
  if (audit.status !== "PASS") {
    throw new Error(
      "CV factual audit is not PASS. Resume upload blocked."
    );
  }

  const safeFilename = value =>
    String(value || "")
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");

  const company = safeFilename(
    job.company || "Target_Company"
  );

  const role = safeFilename(
    job.title || "Tailored_CV"
  );

  const filename = "Apurva_Singh_CV.pdf";

const resumePath = path.resolve(
  "CV",
  company,
  role,
  filename
);

  if (!fs.existsSync(resumePath)) {
    throw new Error(`Tailored resume not found: ${resumePath}`);
  }
  const jobTime = Date.parse(job.extractedAt || "");
  if (!Number.isFinite(jobTime) ||
      fs.statSync(resumePath).mtimeMs < jobTime - 2000 ||
      fs.statSync("cv_audit.json").mtimeMs < jobTime - 2000) {
    throw new Error("Stale CV or audit relative to current job extraction. Run node run-agent.js first.");
  }

  return {
    resumePath,
    filename
  };
}


async function uploadTailoredResume(page, isApplicationControl) {
  // Determine whether this is the active resume step before touching local files.
  const state = await page.evaluate(() => {
    // Only inspect the application text before LinkedIn's underlying job page.
    // The alert "Resume uploaded successfully" does NOT establish correct CV
    // selection, and must never by itself trigger a successful upload result.
    const lines=(document.body.innerText||"").split(/\n/).map(x=>x.trim()).filter(Boolean);
    const idx=lines.findIndex((x,i)=>i<=3&&/^apply to\s+.+$/i.test(x));
    const boundary=idx>=0?lines.findIndex((x,i)=>i>idx&&
      /^(?:\d+\s+notifications?|people you can reach out to|about the job)$/i.test(x)):-1;
    const part=idx<0?[]:lines.slice(idx+1,boundary>idx?boundary:Math.min(idx+90,lines.length));
    const resumeLabel=part.some(x=>
      /^(?:resume(?:\s*\/\s*cv)?|your resume|upload (?:a|your)?\s*resume)(?:\s*[*:]|\s*\((?:required|optional)\))?$/i.test(x));
    const uploadPrompt=part.some(x=>
      /select or upload (?:a )?resume|upload (?:a |your )?resume|upload (?:a |your )?cv|choose file|browse files?/i.test(x));
    return {isResumeStep:resumeLabel||uploadPrompt,
      resumeLabel,uploadPrompt};
  });
  if (!state.isResumeStep) return { resumePage: false, uploaded: false };

  const { resumePath, filename } = getTailoredResumePath();
  const expectedSize = fs.statSync(resumePath).size;
  const expectedHash = crypto.createHash("sha256")
    .update(fs.readFileSync(resumePath)).digest("hex");
  console.log("\n=== RESUME STEP DETECTED ===");
  console.log("Local source:", resumePath);
  console.log("Local PDF bytes:", expectedSize);
  console.log("Local SHA256:", expectedHash);

  // Bind the verification to the EXACT input returned by this file chooser.
  // Older hidden inputs can still contain a different PDF with the same name.
  const controls = page.getByRole("button", {
    name: /^(Upload resume|Upload CV|Choose file|Browse)$/i
  });
  let uploadInput = null;
  for (let i = 0; i < await controls.count(); i++) {
    const control = controls.nth(i);
    if (!(await control.isVisible().catch(() => false)) ||
        !(await isApplicationControl(control))) continue;
    try {
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser", { timeout: 5000 }),
        control.click()
      ]);
      uploadInput = chooser.element();
      await chooser.setFiles(resumePath);
      console.log("Fresh upload initiated using file chooser input.");
      break;
    } catch (err) {
      console.log("Upload control could not select file:", err.message);
      uploadInput = null;
    }
  }
  if (!uploadInput) {
    console.log("STOP: No reliable fresh-upload control was usable.");
    return { resumePage: true, uploaded: false };
  }

  let proof = null;
  for (let attempt = 0; attempt < 12; attempt++) {
    proof = await uploadInput.evaluate(async e => {
      const f = e.files && e.files[0];
      if (!f) return { filePresent: false };
      const bytes = await f.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const sha256 = [...new Uint8Array(digest)]
        .map(b => b.toString(16).padStart(2, "0")).join("");
      return { filePresent: true, name: f.name, size: f.size, sha256 };
    }).catch(e => ({ filePresent: false, error: e.message }));
    if (proof.filePresent) break;
    await page.waitForTimeout(250);
  }
  console.log("Fresh chooser input file:", JSON.stringify(proof));
  if (!proof?.filePresent || proof.name !== filename ||
      proof.size !== expectedSize || proof.sha256 !== expectedHash) {
    console.log("STOP: The new upload input does not match the local tailored PDF.");
    return { resumePage: true, uploaded: false };
  }

  // LinkedIn may replace the uploaded-resume card rather than add another.
  // Require a checked card inside the uploaded-resume container, not a saved card.
  let selected = null;
  for (let attempt = 0; attempt < 20; attempt++) {
    await page.waitForTimeout(500);
    selected = await page.evaluate(() => {
      const root = document.querySelector("#easyApplyUploadedResumeRef");
      if (!root) return { supported: false };
      const radios = [...root.querySelectorAll('input[type="radio"]')];
      const idx = radios.findIndex(r => r.checked);
      const selectedName = idx >= 0 ? radios[idx].getAttribute("aria-label") : null;
      const busy = !!root.querySelector('[role="progressbar"], [aria-busy="true"], [class*="spinner"], [class*="loading"]');
      const errors = [...root.querySelectorAll('[role="alert"], [class*="error"]')]
        .map(e => (e.innerText || "").trim()).filter(Boolean);
      return { supported: true, count: radios.length, selectedIndex: idx,
        selectedName, busy, errors };
    });
    if (selected.supported && selected.selectedIndex === 0 &&
        selected.selectedName === filename && !selected.busy && !selected.errors.length) break;
  }
  console.log("LinkedIn uploaded-resume selection:", JSON.stringify(selected));
  if (!selected?.supported || selected.selectedIndex !== 0 ||
      selected.selectedName !== filename || selected.busy || selected.errors?.length) {
    console.log("STOP: Fresh upload selection/completion could not be established.");
    return { resumePage: true, uploaded: false };
  }

  console.log("VERIFIED: Fresh chooser input bytes match the local tailored PDF (SHA-256).");
  console.log("VERIFIED: LinkedIn uploaded-resume card is selected; no upload error/progress detected.");
  console.log("NOTE: Server-stored file contents remain unverified without LinkedIn preview/download.");
  return { resumePage: true, uploaded: true };
}

(async () => {

  const profile = JSON.parse(
    fs.readFileSync("profile.json", "utf8")
  );

  const browser = await chromium.connectOverCDP(
    "http://" + "127.0.0.1:9222"
  );

  const pages = browser.contexts()[0].pages();
  const page = pages[pages.length - 1];

  console.log("\n=== APURVA JOB AGENT ===");
  console.log("Page:", await page.title());

  const MAX_STAGES = 10;

  // Once the exact job-specific CV is verified during this application,
  // do not try to upload it again on later stages.
  let tailoredResumeVerified = false;

  const phone = profile.personal.phone
    .replace(/\D/g, "")
    .slice(-10);

  const job = JSON.parse(fs.readFileSync("current_job.json", "utf8"));
  // Fail closed if the open LinkedIn job differs from the prepared CV target.
  const currentTitle = (await page.title()).split("|").map(x => x.trim());
  const norm = x => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const pageJobId = (page.url().match(/\/jobs\/view\/(\d+)/) || [])[1];
  const savedJobId = (String(job.url || "").match(/\/jobs\/view\/(\d+)/) || [])[1];
  if (!pageJobId || !savedJobId || pageJobId !== savedJobId ||
      norm(currentTitle[0]) !== norm(job.title) ||
      norm(currentTitle[1]) !== norm(job.company)) {
    throw new Error(`JOB MISMATCH: browser=${await page.title()} [${pageJobId || "no id"}] vs prepared=${job.title} | ${job.company} [${savedJobId || "no id"}]. Upload blocked.`);
  }
  // Verify the prepared CV/audit even when resuming beyond the resume page.
  // Browser state is authoritative; a checkpoint never authorizes skipping
  // steps, filling stale form fields, or assuming an uploaded CV is correct.
  const { resumePath: checkpointPdf } = getTailoredResumePath();
  const priorState = loadCheckpoint(job, checkpointPdf);
  if (priorState.mismatch) console.log("IGNORING STALE CHECKPOINT:",priorState.mismatch);
  else if (priorState.checkpoint) {
    const c=priorState.checkpoint;
    console.log("SAVED APPLICATION CHECKPOINT:",c.step+"/"+c.total,
      "|",c.status,"|",c.updatedAt);
  } else {
    console.log("NO SAVED APPLICATION CHECKPOINT — WILL CAPTURE LIVE LINKEDIN PROGRESS");
  }
  function recordProgress(progress,status='IN_PROGRESS',note='') {
    const { record, filename } = saveCheckpoint(job,checkpointPdf,progress,status,note);
    console.log("CHECKPOINT SAVED:",record.step+"/"+record.total,"|",record.status);
    return record;
  }
  function progressFromVerifiedState(state) {
    const m=String(state?.progress||"").match(/^(\d+)\s*\/\s*(\d+)\s+pages?$/i);
    if(!m)throw new Error("Cannot checkpoint: application page progress not positively identified.");
    return validateProgress({step:Number(m[1]),total:Number(m[2])});
  }

  function expectedCompensationLPA() {
    const location = String(job.location || job.jobLocation || "").toLowerCase();
    const ncr = /gurugram|gurgaon|delhi|noida|faridabad|ghaziabad|ncr/.test(location);
    if (!location || /remote|multiple|various/.test(location)) return null;
    const budget = Number(job.salaryBudgetMaxLPA || job.budgetMaxLPA);
    if (Number.isFinite(budget) && budget > 0) {
      if (budget <= 60) return 60;
      if (budget <= 75) return 70;
    }
    return ncr ? profile.compensation.expectedDelhiNCR
               : profile.compensation.expectedOtherLocations;
  }

  // The page may expose Easy Apply as an inline application (without a
  // role=dialog or HTML form). Verify its heading, company and progress
  // before ANY field editing or step navigation.
  async function verifiedApplicationState() {
    const state=await page.evaluate(expectedCompany=>{
      const normalize=t=>String(t||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
      const visible=e=>!!e&&e.getClientRects().length>0&&
        getComputedStyle(e).visibility!=='hidden';
      const lines=(document.body?.innerText||'').split(/\n/)
        .map(x=>x.trim()).filter(Boolean).slice(0,45);
      const idx=lines.findIndex((x,i)=>i<=3&&/^apply to\s+.+$/i.test(x));
      const heading=idx>=0?lines[idx]:'';
      const company=heading.replace(/^apply to\s+/i,'').trim();
      const content=idx>=0?lines.slice(idx+1,idx+20):[];
      const progress=content.find(x=>/^\d+\s*\/\s*\d+\s+pages?$/i.test(x))||'';
      const section=content.find(x=>
        /^(contact info|contact information|resume|additional questions|screening questions|review|work experience|education)(?:\s*[*:]|\s*\((?:required|optional)\))?$/i.test(x))||'';
      // Later Easy Apply pages can rename or omit the section heading.
      // Validate the exact employer and application-only navigation instead.
      const hs=[...document.querySelectorAll('h1,h2,h3,[role="heading"]')].filter(visible);
      const app=hs.find(e=>normalize(e.innerText)===normalize('Apply to '+expectedCompany));
      const after=(a,b)=>!!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
      const background=hs.find(e=>app&&after(app,e)&&
        /^(?:\d+\s+notifications?|people you can reach out to|about the job|set alert for similar jobs)$/i.test((e.innerText||'').trim()));
      const inApp=e=>!!(app&&background&&after(app,e)&&after(e,background));
      const navigation=[...document.querySelectorAll('button')]
        .filter(e=>visible(e)&&inApp(e)&&/^(next|review|submit application)$/i.test((e.innerText||'').trim()))
        .map(e=>(e.innerText||'').trim());
      const p=progress.match(/^(\d+)\s*\/\s*(\d+)\s+pages?$/i);
      const validProgress=!!p&&Number(p[1])>=1&&Number(p[1])<=Number(p[2])&&Number(p[2])<=20;
      const inline=!!heading&&normalize(company)===normalize(expectedCompany)&&
        validProgress&&!!app&&!!background&&navigation.length>0;
      // Preserve support for older LinkedIn forms that have an explicit
      // accessible modal and a progress indicator.
      const modal=[...document.querySelectorAll('[role="dialog"],[aria-modal="true"],.jobs-easy-apply-modal')]
        .filter(visible).some(root=>{
          const t=root.innerText||'';
          return normalize(t).includes(normalize('Apply to '+expectedCompany))&&
            /\d+\s*\/\s*\d+\s+pages?/i.test(t)&&
            !!root.querySelector('input,select,textarea');
        });
      return {ready:inline||modal,inline,modal,heading,progress,section:section||'(unrecognized)',navigation};
    },job.company);
    const liveId=(page.url().match(/\/jobs\/view\/(\d+)/)||[])[1];
    const liveTitle=(await page.title()).split('|').map(x=>x.trim());
    if(liveId!==savedJobId||norm(liveTitle[0])!==norm(job.title)||
       norm(liveTitle[1])!==norm(job.company))
      throw new Error('JOB CHANGED during Easy Apply. No further fields touched.');
    return state;
  }

  // Only act on visible inputs belonging to the currently open application,
  // never an unrelated LinkedIn search/filter/profile field in the background.
  async function isApplicationControl(locator) {
    return locator.evaluate((el,company)=>{
      const normalize=t=>String(t||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
      const visible=e=>!!e&&e.getClientRects().length>0&&
        getComputedStyle(e).visibility!=='hidden';
      if(!visible(el))return false;
      const modal=el.closest('[role="dialog"],[aria-modal="true"],.jobs-easy-apply-modal');
      if(modal&&normalize(modal.innerText).includes(normalize('Apply to '+company)))return true;
      const hs=[...document.querySelectorAll('h1,h2,h3,[role="heading"]')].filter(visible);
      const app=hs.find(e=>normalize(e.innerText)===normalize('Apply to '+company));
      const after=(a,b)=>!!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
      const background=hs.find(e=>app&&after(app,e)&&
        /^(?:\d+\s+notifications?|people you can reach out to|about the job|set alert for similar jobs)$/i.test((e.innerText||'').trim()));
      return !!(app&&background&&after(app,el)&&after(el,background));
    },job.company).catch(()=>false);
  }

  // The LinkedIn job page also has unrelated "Next" buttons for carousels.
  // Locate only a control that appears after the application heading and
  // before the underlying job page. Stop if no unique control is found.
  async function applicationButton(label,{allowDisabled=false}={}) {
    const diagnostic=await page.locator('button').evaluateAll((buttons,args)=>{
      const normalize=t=>String(t||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
      const visible=e=>!!e&&e.getClientRects().length>0&&
        getComputedStyle(e).visibility!=='hidden';
      const headings=[...document.querySelectorAll('h1,h2,h3,[role="heading"]')]
        .filter(visible);
      const appHeading=headings.find(e=>
        normalize(e.innerText)===normalize('Apply to '+args.company));
      const after=(a,b)=>!!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
      const background=headings.find(e=>appHeading&&after(appHeading,e)&&
        /^(?:\d+\s+notifications?|people you can reach out to|about the job|set alert for similar jobs)$/i.test((e.innerText||'').trim()));
      const indices=[];
      for(let i=0;i<buttons.length;i++){
        const b=buttons[i];
        if(!visible(b)||!args.allowDisabled&&(b.disabled||b.getAttribute('aria-disabled')==='true'))continue;
        if((b.innerText||'').trim().toLowerCase()!==args.label.toLowerCase())continue;
        if(b.getAttribute('data-testid')==='pagination-controls-next-button-visible')continue;
        const modal=b.closest('[role="dialog"],[aria-modal="true"],.jobs-easy-apply-modal');
        const inModal=modal&&normalize(modal.innerText).includes(normalize('Apply to '+args.company));
        const inInline=appHeading&&background&&after(appHeading,b)&&after(b,background);
        if(inModal||inInline)indices.push(i);
      }
      return {indices,heading:appHeading?.innerText?.trim().slice(0,90)||'',
        backgroundHeading:background?.innerText?.trim().slice(0,90)||'',
        matches:buttons.filter(b=>visible(b)&&(b.innerText||'').trim().toLowerCase()===args.label.toLowerCase()).length};
    },{label,company:job.company,allowDisabled});
    if(diagnostic.indices.length!==1){
      if(diagnostic.matches>0||diagnostic.indices.length>0)
        console.log('APPLICATION CONTROL NOT UNIQUE:',label,JSON.stringify(diagnostic));
      return null;
    }
    return page.locator('button').nth(diagnostic.indices[0]);
  }

  // ==================================================
  // HELPER: CHECK FINAL SUBMIT
  // ==================================================

  async function finalSubmitVisible() {
    return !!(await applicationButton("Submit application",{allowDisabled:true}));
  }

  // ==================================================
  // HELPER: CAPTCHA / OTP / VERIFICATION
  // ==================================================

  async function humanVerificationVisible() {

    const bodyText = (
      await page.locator("body")
        .innerText()
        .catch(() => "")
    ).toLowerCase();

    const signals = [
      "captcha",
      "verification code",
      "enter the code",
      "one-time password",
      "one time password",
      "security verification"
    ];

    return signals.some(
      signal => bodyText.includes(signal)
    );
  }

  // ==================================================
  // HELPER: STANDARD PROFILE FIELDS
  // ==================================================

  async function fillStandardFields() {

    console.log("\n=== AUTO FILL ===");

    const standardFields = [
      {
        labels: [
          "Phone*",
          "Mobile phone number*",
          "Phone number*"
        ],
        value: phone
      },
      {
        labels: [
          "First name*",
          "First Name*"
        ],
        value:
          profile.personal.fullName.split(" ")[0]
      },
      {
        labels: [
          "Last name*",
          "Last Name*"
        ],
        value:
          profile.personal.fullName
            .split(" ")
            .slice(1)
            .join(" ")
      },
      {
        labels: [
          "City*",
          "Current city*"
        ],
        value: profile.personal.city || profile.personal.location || ""
      }
    ];

    for (const item of standardFields) {

      for (const label of item.labels) {

        try {

          const field = page.getByLabel(
            label,
            { exact: true }
          );

          if (
            await field.count() === 1 &&
            await field.isVisible() &&
            await isApplicationControl(field)
          ) {

            const type =
              await field.getAttribute("type");

            if (
              type !== "radio" &&
              type !== "checkbox"
            ) {

              const existing =
                await field.inputValue()
                  .catch(() => "");

              if (!existing) {

                await field.fill(
                  String(item.value)
                );

                console.log(
                  "AUTO:",
                  label,
                  "=>",
                  item.value
                );
              }

              break;
            }
          }

        } catch {}
      }
    }
  }

  // ==================================================
  // HELPER: SCREENING QUESTIONS
  // ==================================================

  async function fillScreeningQuestions() {

    console.log("\n=== SCREENING ANSWERS ===");

    const fields = page.locator(
      'input:not([type="hidden"]), textarea, select'
    );

    const unknownQuestions = [];

    for (let i = 0; i < await fields.count(); i++) {

      const field = fields.nth(i);

      try {

        if (!(await field.isVisible()) ||
            !(await isApplicationControl(field))) {
          continue;
        }

        const data = await field.evaluate(e => ({
          type: e.type || e.tagName,
          label:
            e.labels?.[0]?.innerText?.trim() || "",
          aria:
            e.getAttribute("aria-label") || "",
          value: e.value || "",
          required:
            e.required ||
            e.getAttribute("aria-required") === "true"
        }));

        const question =
          (data.label || data.aria || "").trim();

        if (
          !question ||
          question === "Select language"
        ) {
          continue;
        }

        if (data.value) {

          console.log(
            "ANSWERED:",
            question,
            "=>",
            data.value
          );

          continue;
        }

        const q = question.toLowerCase();

        let answer = null;

        // --------------------------------------------
        // EXPERIENCE
        // --------------------------------------------

        if (
          q.includes("product development")
        ) {
          answer =
            profile.experienceSkills
              .productDevelopmentYears;
        }

        else if (
          q.includes("product launch")
        ) {
          answer =
            profile.experienceSkills
              .productLaunchYears;
        }

        else if (
          q.includes("product lifecycle management")
        ) {
          answer =
            profile.experienceSkills
              .productLifecycleManagementYears;
        }

        else if (
          q.includes("product road mapping") ||
          q.includes("product roadmapping") ||
          q.includes("product roadmap")
        ) {
          answer =
            profile.experienceSkills
              .productRoadMappingYears;
        }

        else if (
          q.includes("user experience") ||
          q.includes("(ux)")
        ) {
          answer =
            profile.experienceSkills
              .userExperienceYears;
        }

        else if (
          q.includes("product management") &&
          q.includes("experience")
        ) {
          answer =
            profile.experienceSkills
              .productManagementYears;
        }

        else if (
          q.includes("total") &&
          q.includes("experience") &&
          q.includes("year")
        ) {
          answer =
            profile.applicationAnswers
              .totalExperienceYears;
        }

        else if (
          q.includes("years of experience") &&
          !q.includes("with")
        ) {
          answer =
            profile.applicationAnswers
              .totalExperienceYears;
        }

        // --------------------------------------------
        // COMPENSATION
        // --------------------------------------------

        else if (
          q.includes("current ctc") ||
          q.includes("current compensation") ||
          q.includes("current salary")
        ) {
          answer =
            profile.compensation.currentCTCLPA;
        }

        else if (
          /expected (ctc|compensation|salary)|salary expectation|expected annual salary/.test(q)
        ) {
          // Only auto-fill when the question explicitly uses LPA/lakhs,
          // or a human has already answered it. Never guess units.
          const units = `${question} ${await field.getAttribute("placeholder") || ""}`.toLowerCase();
          if (/\blpa\b|\blakhs?\b|\blacs?\b/.test(units)) {
            answer = expectedCompensationLPA();
          } else {
            console.log("EXPECTED COMPENSATION: units unclear; asking human.");
          }
        }

        // --------------------------------------------
        // NOTICE PERIOD
        // --------------------------------------------

        else if (
          q.includes("notice period") &&
          q.includes("day")
        ) {
          answer =
            profile.applicationAnswers
              .noticePeriodDays;
        }

        else if (
          q.includes("notice period")
        ) {
          answer =
            profile.applicationAnswers
              .noticePeriod;
        }

        // Previously confirmed answers take precedence over generic rules.
        const stored = savedAnswers[questionKey(question)];
        if (stored && stored.type === "text" &&
            !["radio", "checkbox", "select-one", "file"].includes(data.type)) {
          answer = stored.value;
          console.log("REUSED SAVED ANSWER:", question, "=>", answer);
        }

        // --------------------------------------------
        // SAFE TEXT / NUMBER FILLING
        // --------------------------------------------

        if (
          answer !== null &&
          answer !== undefined &&
          data.type !== "radio" &&
          data.type !== "checkbox" &&
          data.type !== "select-one"
        ) {

          await field.fill(String(answer));

          console.log(
            "AUTO SCREENING:",
            question,
            "=>",
            answer
          );

          continue;
        }

        // Ask in the terminal for new required text/number questions.
        if ((data.required || question.endsWith("*")) &&
            !["radio", "checkbox", "select-one", "file"].includes(data.type)) {
          const response = await promptHuman(question);
          if (response) {
            if (data.type === "number" && !Number.isFinite(Number(response.value))) {
              console.log("INVALID NUMBER: answer not filled.");
            } else {
              await field.fill(response.value);
              if (response.remember) saveAnswer(question, response.value, "text");
              console.log("HUMAN ANSWER FILLED:", question, "=>", response.value);
              continue;
            }
          }
        }

        // --------------------------------------------
        // UNKNOWN REQUIRED QUESTION
        // --------------------------------------------

        if (
          data.required ||
          question.endsWith("*")
        ) {

          if (
            !unknownQuestions.includes(question)
          ) {
            unknownQuestions.push(question);
          }

          console.log(
            "UNKNOWN REQUIRED:",
            question
          );
        }

      } catch (error) { console.log("SCREENING FIELD ERROR:", error.message); }
    }

    return unknownQuestions;
  }

  // Required radio groups are not text fields. Ask rather than guess.
  async function unansweredRequiredChoices() {
    return page.evaluate(company => {
      const visible = e => !!(e.getClientRects().length) &&
        getComputedStyle(e).visibility !== "hidden";
      const result = [];
      const normalize=t=>String(t||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
      const hs=[...document.querySelectorAll('h1,h2,h3,[role="heading"]')].filter(visible);
      const app=hs.find(e=>normalize(e.innerText)===normalize('Apply to '+company));
      const after=(a,b)=>!!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
      const background=hs.find(e=>app&&after(app,e)&&
        /^(?:\d+\s+notifications?|people you can reach out to|about the job|set alert for similar jobs)$/i.test((e.innerText||'').trim()));
      const inApp=e=>{
        const modal=e.closest('[role="dialog"],[aria-modal="true"],.jobs-easy-apply-modal');
        if(modal&&normalize(modal.innerText).includes(normalize('Apply to '+company)))return true;
        return !!(app&&background&&after(app,e)&&after(e,background));
      };
      const groups = [...document.querySelectorAll('fieldset, [role="radiogroup"]')];
      for (const group of groups) {
        if (!visible(group)||!inApp(group)) continue;
        const radios = [...group.querySelectorAll('input[type="radio"], [role="radio"]')];
        if (!radios.length) continue;
        const heading = group.querySelector('legend, [id*="label"], [class*="label"]');
        const question = (heading?.innerText || group.getAttribute("aria-label") || "").trim();
        const required = radios.some(r => r.required || r.getAttribute("aria-required") === "true") ||
          group.getAttribute("aria-required") === "true" || /\*$/.test(question) ||
          !!group.querySelector('[class*="required"], [aria-label="Required"]');
        const answered = radios.some(r => r.checked || r.getAttribute("aria-checked") === "true");
        if (required && !answered) result.push(question || "Unanswered required choice");
      }
      // LinkedIn often uses radios grouped by name without fieldsets.
      const radios = [...document.querySelectorAll('input[type="radio"]')].filter(r=>visible(r)&&inApp(r));
      const names = [...new Set(radios.map(r => r.name).filter(Boolean))];
      for (const name of names) {
        const set = radios.filter(r => r.name === name);
        if (set.some(r => r.checked)) continue;
        const parent = set[0].closest('fieldset, [role="radiogroup"], [data-test-form-element]') ||
          set[0].parentElement?.parentElement?.parentElement;
        const txt = (parent?.innerText || "").trim();
        const question = txt.split("\\n").map(x => x.trim()).find(x => x.endsWith("*")) || "";
        if ((set.some(r => r.required) || question) && !result.includes(question)) {
          result.push(question || "Unanswered required radio question");
        }
      }
      return result;
    },job.company);
  }

  async function applicationProgress() {
    return page.evaluate(() => {
      const text = document.body.innerText || "";
      const pages = text.match(/(\d+)\s*\/\s*(\d+)\s*pages?/i);
      const heading = text.slice(0, 450);
      return { step: pages ? Number(pages[1]) : null, total: pages ? Number(pages[2]) : null, heading };
    });
  }

  // ==================================================
  // HELPER: SAFE NEXT
  // ==================================================

  async function findSafeNext() {
    return applicationButton("Next");
  }

  // ==================================================
  // HELPER: SAFE REVIEW
  // ==================================================

  async function findReview() {
    return applicationButton("Review");
  }

  // ==================================================
  // MAIN MULTI-STAGE LOOP
  // ==================================================

  for (let pass = 1; pass <= MAX_STAGES; pass++) {
    await page.waitForTimeout(1000);
    const formState = await verifiedApplicationState();
    if (!formState.ready) {
      console.log("STOP: Easy Apply surface is no longer verifiable:",JSON.stringify(formState));
      console.log("Saved checkpoint is unchanged. No fields touched and no submission.");
      process.exit(0);
    }
    const live=progressFromVerifiedState(formState);
    if(pass===1&&priorState.checkpoint) {
      const saved=priorState.checkpoint;
      console.log("RESUME CHECK:",saved.step+"/"+saved.total,"saved vs",
        live.step+"/"+live.total,"currently visible");
      if(saved.step!==live.step||saved.total!==live.total)
        console.log("LIVE LINKEDIN STEP TAKES PRECEDENCE; previous checkpoint is advisory only.");
    }
    console.log("\n================================");
    console.log("LIVE APPLICATION STEP:",live.step+"/"+live.total,"| pass",pass);
    console.log("================================");
    console.log("VERIFIED APPLICATION:",formState.heading||job.company,
      "|",formState.progress,"|",formState.section);
    recordProgress(live,'IN_PROGRESS','Observed and verified current live Easy Apply stage');

    // ----------------------------------------------
    // CAPTCHA / OTP SAFETY
    // ----------------------------------------------

    if (await humanVerificationVisible()) {

      console.log(
        "\n=== HUMAN VERIFICATION REQUIRED ==="
      );

      console.log(
        "CAPTCHA / OTP / SECURITY CHECK DETECTED"
      );

      console.log(
        "PLEASE COMPLETE IT MANUALLY"
      );

      console.log(
        "\nSTOPPED FOR HUMAN CONTROL"
      );
      recordProgress(live,'NEEDS_HUMAN_REVIEW','Complete CAPTCHA/OTP manually');
      process.exit(0);
    }

    

    // ----------------------------------------------
// FILL
// ----------------------------------------------

// ----------------------------------------------
    // TAILORED RESUME UPLOAD / HARD SAFETY GATE
    // ----------------------------------------------

    if (!tailoredResumeVerified) {
      const resumeResult = await uploadTailoredResume(page,isApplicationControl);

      if (resumeResult.resumePage && resumeResult.uploaded) {
        tailoredResumeVerified = true;
        console.log("✅ Resume verification locked for this application");
      }

      if (resumeResult.resumePage && !resumeResult.uploaded) {
        console.log("\n=== HUMAN INPUT REQUIRED ===");
        console.log("RESUME UPLOAD REQUIRES HUMAN PREVIEW AND SELECTION VERIFICATION");
        console.log("NEXT / REVIEW BLOCKED");
        console.log("STOPPED FOR MANUAL INSPECTION");
        console.log("\n=== SAFETY ===");
        console.log("SUBMIT APPLICATION WAS NOT CLICKED");
        recordProgress(live,'NEEDS_RESUME_VERIFICATION','Resume upload could not be verified');
        process.exit(0);
      }
    }

    await fillStandardFields();

const unknownQuestions =
  await fillScreeningQuestions();

    const unansweredChoices = await unansweredRequiredChoices();
    for (const question of unansweredChoices) {
      if (!unknownQuestions.includes(question)) unknownQuestions.push(question);
    }

    // For required choice controls, ask the user to select on LinkedIn.
    // Never guess radio/checkbox answers or navigate past an unanswered choice.
    if (unansweredChoices.length) {
      console.log("\n=== REQUIRED CHOICES ===");
      for (const q of unansweredChoices) console.log("SELECT IN LINKEDIN:", q);
      const rl = readline.createInterface({ input: stdin, output: stdout });
      try { await rl.question("Complete these choices in the browser, then press Enter to recheck... "); }
      finally { rl.close(); }
      const stillMissing = await unansweredRequiredChoices();
      for (const q of unansweredChoices) {
        const idx = unknownQuestions.indexOf(q);
        if (idx >= 0 && !stillMissing.includes(q)) unknownQuestions.splice(idx, 1);
      }
    }

    // ----------------------------------------------
    // UNKNOWN QUESTION SAFETY
    // ----------------------------------------------

    if (unknownQuestions.length > 0) {

      console.log(
        "\n=== HUMAN INPUT REQUIRED ==="
      );

      console.log(
        "Agent found required question(s) it cannot safely answer."
      );

      for (
        const question of unknownQuestions
      ) {

        console.log(
          "ASK APURVA:",
          question
        );
      }

      console.log(
        "\nSTOPPED - NO ANSWER WAS INVENTED"
      );

      console.log("\n=== SAFETY ===");

      console.log(
        "SUBMIT APPLICATION WAS NOT CLICKED"
      );
      recordProgress(live,'NEEDS_HUMAN_REVIEW','Required question or choice needs review');
      process.exit(0);
    }

    // Final Submit can be visible on a ONE-PAGE application from the start.
    // Only inspect it AFTER attempting CV upload and filling screening fields.
    // Never click Submit, under any circumstance.
    if (await finalSubmitVisible()) {
      if (!tailoredResumeVerified) {
        console.log("\nSTOP: Submit is visible but this run has NOT verified a fresh tailored CV upload.");
        console.log("Inspect the LinkedIn resume section manually. No submission performed.");
      } else {
        console.log("\n=== SAFE NAVIGATION ===");
        console.log("FINAL APPLICATION STAGE — CV VERIFIED");
        console.log("STOPPED BEFORE SUBMISSION");
        console.log("REVIEW DETAILS AND SUBMIT MANUALLY IF APPROVED");
      }
      console.log("SUBMIT APPLICATION WAS NOT CLICKED");
      recordProgress(live,tailoredResumeVerified?'AT_REVIEW_NOT_SUBMITTED':'NEEDS_RESUME_VERIFICATION',
        tailoredResumeVerified?'Awaiting user review and manual submission':
          'Verify selected resume manually; earlier upload proof is not persisted');
      process.exit(0);
    }

    // Give LinkedIn time to enable navigation
    // after fields have been filled.

    await page.waitForTimeout(750);

    // ----------------------------------------------
    // NEXT
    // ----------------------------------------------

    const nextButton =
      await findSafeNext();

    if (nextButton) {

      console.log(
        "\n=== SAFE NAVIGATION ==="
      );

      console.log(
        "SAFE EASY APPLY NEXT FOUND"
      );

      console.log("CLICKING NEXT...");

      const before = await applicationProgress();
      if(before.step!==live.step||before.total!==live.total)
        throw new Error("Live step changed before Next click. No navigation attempted.");
      await nextButton.click();
      await page.waitForTimeout(1500);
      const after = await applicationProgress();
      const nextState=await verifiedApplicationState();
      if(!nextState.ready || before.step===null || after.step===null ||
         after.step!==before.step+1 || after.total!==before.total ||
         String(nextState.progress).replace(/\s+/g,'')!==
         (after.step+'/'+after.total+'pages')) {
        console.log("STOP: Next did not confirm a valid next application stage.");
        recordProgress(live,'NAVIGATION_UNVERIFIED','Next click did not yield a verified next page');
        console.log("SUBMIT APPLICATION WAS NOT CLICKED");
        process.exit(0);
      }
      recordProgress({step:after.step,total:after.total},'IN_PROGRESS','Next stage verified after navigation');
      console.log("NEXT ADVANCED:", before.step, "=>", after.step);
      continue;
    }

    // ----------------------------------------------
    // REVIEW
    // ----------------------------------------------

    const reviewButton =
      await findReview();

    if (reviewButton) {

      console.log(
        "\n=== SAFE NAVIGATION ==="
      );

      console.log(
        "SAFE REVIEW BUTTON FOUND"
      );

      console.log(
        "CLICKING REVIEW..."
      );

      const before = await applicationProgress();
      if(before.step!==live.step||before.total!==live.total)
        throw new Error("Live step changed before Review click. No navigation attempted.");
      await reviewButton.click();
      await page.waitForTimeout(1500);
      const after = await applicationProgress();
      const reviewState=await verifiedApplicationState();
      if(!reviewState.ready||before.step===null||after.step===null||
         after.step!==before.step+1||after.total!==before.total||
         String(reviewState.progress).replace(/\s+/g,'')!==
         (after.step+'/'+after.total+'pages')){
        console.log("STOP: Review did not confirm a valid next application stage.");
        recordProgress(live,'NAVIGATION_UNVERIFIED','Review click did not yield a verified next page');
        console.log("SUBMIT APPLICATION WAS NOT CLICKED");
        process.exit(0);
      }
      recordProgress({step:after.step,total:after.total},'IN_PROGRESS','Review stage verified after navigation');
      console.log("REVIEW ADVANCED:", before.step, "=>", after.step);
      continue;
    }

    // ----------------------------------------------
    // NOTHING SAFE TO DO
    // ----------------------------------------------

    console.log(
      "\n=== HUMAN INPUT REQUIRED ==="
    );

    console.log(
      "NO SAFE NEXT OR REVIEW ACTION FOUND"
    );

    console.log(
      "STOPPED FOR MANUAL INSPECTION"
    );

    console.log("\n=== SAFETY ===");

    console.log(
      "SUBMIT APPLICATION WAS NOT CLICKED"
    );
    recordProgress(live,'NEEDS_HUMAN_REVIEW','No safe next/review control found');
    process.exit(0);
  }

  // ==================================================
  // MAXIMUM STAGE SAFETY
  // ==================================================

  console.log(
    "\n=== MAXIMUM STAGE LIMIT REACHED ==="
  );

  console.log(
    "Agent stopped after",
    MAX_STAGES,
    "processing passes. Resume uses LinkedIn's live step."
  );

  console.log(
    "MANUAL INSPECTION REQUIRED"
  );

  console.log("\n=== SAFETY ===");

  console.log(
    "SUBMIT APPLICATION WAS NOT CLICKED"
  );

  process.exit(0);

})().catch(error => {

  console.error("\nAGENT ERROR:");
  console.error(error);

  process.exit(1);

});