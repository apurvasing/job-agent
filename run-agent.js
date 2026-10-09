// Save as run-agent.js. Run: node run-agent.js
// LinkedIn Easy Apply: prepare verified CV, open modal, fill, NEVER submit.
// LinkedIn external Apply: prepare CV, open employer portal, stop for manual handling.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { chromium } = require('playwright');
const { createJobContext, saveJobContext, loadJobContext, bindPortal, assertJobIdentity } = require('./job-context');
process.chdir(__dirname);
const CDP = 'http://127.0.0.1:9222';
function stop(message) { throw new Error(message); }
function safeName(s) { return String(s || '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, ''); }
function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function jobId(url) { const s = String(url || ''); return (s.match(/\/jobs\/view\/(\d+)/) || s.match(/[?&]currentJobId=(\d+)/) || [])[1]; }
function run(script) {
  console.log(`\n========== ${script} ==========`);
  const r = spawnSync(process.execPath, [path.join(__dirname, script)], { stdio: 'inherit', cwd: __dirname, env: process.env });
  if (r.error || r.status !== 0) stop(`${script} failed (${r.error?.message || r.status}). Application not continued.`);
}
async function withBrowser(fn) {
  const browser = await chromium.connectOverCDP(CDP);
  try { return await fn(browser); } finally { await browser.close().catch(() => {}); }
}
async function selectJobPage() {
  return withBrowser(async browser => {
    const ctx = browser.contexts()[0];
    if (!ctx) stop('No connected Chrome context.');
    const pages = ctx.pages().filter(p => !p.isClosed());
    const candidates = pages.map(p => ({ page: p, id: jobId(p.url()), direct: /\/jobs\/view\/\d+/.test(p.url()) })).filter(x => x.id);
    if (!candidates.length) stop('Open a LinkedIn job listing first.');
    // Use the most recently listed job ID; prefer its direct-view tab if present.
    const latest = candidates[candidates.length - 1];
    const selected = [...candidates].reverse().find(x => x.direct && x.id === latest.id) || latest;
    const id = selected.id;
    const directUrl = `https://www.linkedin.com/jobs/view/${id}/`;
    // extract-jd.js and apply.js select the last CDP page; ensure it is our job.
    let page = pages[pages.length - 1];
    if (page !== selected.page || !selected.direct) {
      console.log(`Opening direct job page for ID ${id} in the last browser tab.`);
      await page.goto(directUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    }
    if (!/\/jobs\/view\/\d+/.test(page.url())) stop('Could not open direct LinkedIn job page.');
    await page.waitForTimeout(1600);
    const title = await page.title();
    const parts = title.split('|').map(x => x.trim());
    if (parts.length < 3 || !/linkedin/i.test(parts.at(-1))) stop(`LinkedIn job title not recognized: ${title}`);
    console.log(`Active job: ${parts[0]} | ${parts[1]} | ${id}`);
    return { id, title: parts[0], company: parts[1], url: page.url() };
  });
}
async function verifyCurrentJob(initial) {
  return withBrowser(async browser => {
    const page = browser.contexts()[0]?.pages().at(-1);
    if (!page || jobId(page.url()) !== initial.id) stop('Active LinkedIn job changed. Stopped.');
    const parts = (await page.title()).split('|').map(s => s.trim());
    if (norm(parts[0]) !== norm(initial.title) || norm(parts[1]) !== norm(initial.company)) stop('Active job title/company changed. Stopped.');
  });
}
// Read-only inspection of LinkedIn's Easy Apply UI. A browser job listing
// alone is never sufficient evidence that an application form is open.
async function inspectEasyApply(page, expectedCompany='') {
  const state=await page.evaluate((expectedCompany)=>{
    const visible=e=>!!e&&e.getClientRects().length>0&&
      getComputedStyle(e).visibility!=='hidden'&&
      getComputedStyle(e).display!=='none';
    const roots=[...new Set([...document.querySelectorAll(
      '[role="dialog"],[aria-modal="true"],.artdeco-modal,.jobs-easy-apply-modal,'+
      '.jobs-easy-apply-content,#jobs-apply-form,[class*="easy-apply-modal"],'+
      '[class*="easyApplyModal"],[class*="jobs-easy-apply"]'
    )])].filter(visible);
    const scrub=t=>String(t||'').replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[email]')
      .replace(/\+?\d[\d\s\-()]{8,}\d/g,'[number]').trim();
    const signals=roots.map(root=>{
      const text=(root.innerText||'').toLowerCase();
      const fields=[...root.querySelectorAll('input,select,textarea')]
        .filter(e=>visible(e)&&e.type!=='hidden');
      const known=!!root.matches('.jobs-easy-apply-modal,.jobs-easy-apply-content,#jobs-apply-form')||
        !!root.querySelector('#easyApplyUploadedResumeRef,form[id*="jobs-apply"],.jobs-easy-apply-form');
      const modal=!!root.closest('[role="dialog"],[aria-modal="true"],.artdeco-modal')||
        !!root.matches('[role="dialog"],[aria-modal="true"],.artdeco-modal');
      const screening=/contact info|contact information|additional questions|screening questions|work experience|upload resume|select or upload|review your application|submit application/i.test(text);
      const applyHeading=/^apply to\b|\bapplication for\b|\bapply for\b/i.test(text.slice(0,160));
      const hasControls=fields.length>0||
        [...root.querySelectorAll('button')].some(b=>visible(b)&&/^(next|review|submit application)$/i.test((b.innerText||'').trim()));
      const ready=hasControls&&(screening||applyHeading)&&(known||modal);
      return {ready,known,modal,fieldCount:fields.length,
        label:scrub(root.getAttribute('aria-label')||'').slice(0,100),
        text:scrub(root.innerText||'').slice(0,390),
        className:String(root.className||'').slice(0,100)};
    });
    // Some variants have an application container but no dialog semantics.
    const knownForm=[...document.querySelectorAll('form[id*="jobs-apply"],.jobs-easy-apply-form,#jobs-apply-form')]
      .filter(visible);
    const formReady=knownForm.some(root=>
      !!root.querySelector('input:not([type="hidden"]),select,textarea'));
    const buttons=[...document.querySelectorAll('button,[role="button"]')]
      .filter(visible).map(e=>(e.innerText||e.getAttribute('aria-label')||'').trim())
      .filter(t=>/easy apply|apply|next|review|continue|submit|dismiss|close|verify/i.test(t))
      .filter(Boolean).slice(0,16);
    const easyButtons=[...document.querySelectorAll('button,[role="button"],a')]
      .filter(visible).filter(e=>/^easy apply(?:\s|$)/i.test(
        (e.innerText||e.getAttribute('aria-label')||'').trim()))
      .slice(0,8).map(e=>{
        const closest=e.closest('button,a,[role="button"]')||e;
        const p=closest.parentElement;
        const jobCard=closest.closest('[data-job-id],[data-entity-urn],[data-occludable-job-id]');
        const jobId=jobCard?.getAttribute('data-job-id')||
          jobCard?.getAttribute('data-entity-urn')||
          jobCard?.getAttribute('data-occludable-job-id')||'';
        return {
          tag:closest.tagName.toLowerCase(),
          text:scrub(closest.innerText||closest.getAttribute('aria-label')).slice(0,85),
          disabled:!!closest.disabled,
          ariaDisabled:closest.getAttribute('aria-disabled'),
          ariaExpanded:closest.getAttribute('aria-expanded'),
          dataControlName:closest.getAttribute('data-control-name'),
          dataTestId:closest.getAttribute('data-testid'),
          href:closest.tagName==='A'?
            (()=>{try{const u=new URL(closest.href);return u.origin+u.pathname}catch{return''}})():'',
          jobCardId:jobId.slice(0,95),
          elementHtml:closest.outerHTML.slice(0,1000),
          parentHtml:p?.outerHTML.slice(0,650)||''
        };
      });
    const formDetails=[...document.querySelectorAll('form')]
      .filter(visible).slice(0,9).map(el=>({
        id:el.id,action:(()=>{try{const u=new URL(el.action);return u.origin+u.pathname}catch{return''}})(),
        fields:el.querySelectorAll('input,textarea,select').length,
        text:scrub(el.innerText).slice(0,190)
      }));
    const dialogCandidates=[...document.querySelectorAll(
      '[role="dialog"],[aria-modal="true"],.artdeco-modal,.jobs-easy-apply-modal,[class*="easy-apply"]'
    )].slice(0,25).map(e=>({
      tag:e.tagName.toLowerCase(),className:String(e.className||'').slice(0,110),
      visible:visible(e),role:e.getAttribute('role'),ariaHidden:e.getAttribute('aria-hidden'),
      text:scrub(e.innerText).slice(0,160)
    }));
    const pageHeadings=[...document.querySelectorAll('h1,h2,h3,[role="heading"]')]
      .filter(visible).slice(0,16).map(e=>scrub(e.innerText).slice(0,125))
      .filter(Boolean);
    const frontText=scrub((document.body?.innerText||'').slice(0,1900)).slice(0,1000);
    const alerts=[...document.querySelectorAll('[role="alert"],[aria-live="assertive"]')]
      .filter(visible).map(e=>scrub(e.innerText||'').slice(0,210)).filter(Boolean).slice(0,8);
    const bodyText=(document.body?.innerText||'').slice(0,1300);
    // Some LinkedIn Easy Apply variants render ordinary DOM elements, with
    // neither a form nor an accessible modal. Require exact employer identity
    // and multiple independent application-only signals before trusting it.
    const lines=(document.body?.innerText||'').split(/\n/)
      .map(x=>x.trim()).filter(Boolean).slice(0,40);
    const headingIndex=lines.findIndex((x,i)=>i<=3&&/^apply to\s+.+$/i.test(x));
    const heading=headingIndex>=0?lines[headingIndex]:'';
    const appCompany=heading.replace(/^apply to\s+/i,'').trim();
    const standardize=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    const companyMatches=!!expectedCompany&&
      standardize(expectedCompany)===standardize(appCompany);
    const earlyLines=headingIndex>=0?lines.slice(headingIndex+1,headingIndex+18):[];
    const progress=earlyLines.find(x=>/^\d+\s*\/\s*\d+\s+pages?$/i.test(x))||'';
    const section=earlyLines.find(x=>
      /^(contact info|contact information|resume|additional questions|screening questions|review|work experience|education)(?:\s*[*:]|\s*\((?:required|optional)\))?$/i.test(x))||'';
    const after=(a,b)=>!!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
    const hs=[...document.querySelectorAll('h1,h2,h3,[role="heading"]')].filter(visible);
    const applicationHeading=hs.find(e=>standardize(e.innerText)===standardize('Apply to '+expectedCompany));
    const backgroundHeading=hs.find(e=>applicationHeading&&after(applicationHeading,e)&&
      /^(?:\d+\s+notifications?|people you can reach out to|about the job|set alert for similar jobs)$/i.test((e.innerText||'').trim()));
    const inApplication=e=>!!(applicationHeading&&backgroundHeading&&
      after(applicationHeading,e)&&after(e,backgroundHeading));
    const inlineFields=[...document.querySelectorAll('input,select,textarea,[role="combobox"]')]
      .filter(e=>visible(e)&&e.getAttribute('type')!=='hidden'&&inApplication(e));
    const inlineNavigation=[...document.querySelectorAll('button')]
      .filter(e=>visible(e)&&inApplication(e))
      .map(e=>(e.innerText||'').trim())
      .filter(x=>/^(next|review|submit application)$/i.test(x));
    const progressNumbers=progress.match(/^(\d+)\s*\/\s*(\d+)\s+pages?$/i);
    const validProgress=!!progressNumbers&&Number(progressNumbers[1])>=1&&
      Number(progressNumbers[1])<=Number(progressNumbers[2])&&Number(progressNumbers[2])<=20;
    const inlineReady=headingIndex>=0&&companyMatches&&validProgress&&
      !!applicationHeading&&!!backgroundHeading&&inlineNavigation.length>0;
    const inlineEvidence={heading:scrub(heading),companyMatches,progress,section:section||'(unrecognized)',
      appBoundary:!!applicationHeading&&!!backgroundHeading,validProgress,
      applicationFieldCount:inlineFields.length,navigationLabels:inlineNavigation.slice(0,8),
      meetsCriteria:inlineReady};
    const blockers=[
      /\bcaptcha\b/i.test(bodyText)?'CAPTCHA':null,
      /verify your identity|security verification|security check/i.test(bodyText)?'SECURITY_VERIFICATION':null,
      /sign in to apply|log in to apply/i.test(bodyText)?'LOGIN_REQUIRED':null
    ].filter(Boolean);
    return {ready:formReady||signals.some(x=>x.ready)||inlineReady,
      reason:formReady?'LinkedIn application form found':
        signals.some(x=>x.ready)?'Application dialog found':
        inlineReady?'Inline LinkedIn Easy Apply confirmed by company, progress and application-only navigation':
        blockers.length?'Human verification or login screen':'Application form not positively identified',
      rootCount:roots.length,dialogs:signals.slice(0,10),buttons,
      easyButtons,formDetails,dialogCandidates,pageHeadings,frontText,inlineEvidence,
      alerts,blockers};
  },expectedCompany).catch(e=>({ready:false,reason:'Inspection error: '+String(e.message).slice(0,170)}));
  return {jobUrl:page.url(),title:await page.title().catch(()=>''),...state,
    otherFrames:page.frames().filter(f=>f!==page.mainFrame()).map(f=>({
      name:f.name(),url:(()=>{try{const u=new URL(f.url());return u.origin+u.pathname}catch{return 'unknown'}})()
    })).slice(0,8)};
}
function verifyPreparedLinkedInJob(job,pageTitle,pageUrl,tailored,audit) {
  const parts=String(pageTitle).split('|').map(x=>x.trim());
  const browserId=jobId(pageUrl),preparedId=jobId(job.url);
  if(!browserId||!preparedId||browserId!==preparedId||
     norm(parts[0])!==norm(job.title)||norm(parts[1])!==norm(job.company))
    stop('JOB MISMATCH: browser='+pageTitle+' ['+(browserId||'?')+'] vs prepared='+
      job.title+' | '+job.company+' ['+(preparedId||'?')+']. No upload attempted.');
  if(audit.status!=='PASS'||norm(tailored.target?.company)!==norm(job.company)||
     norm(tailored.target?.role)!==norm(job.title))
    stop('CV audit/target mismatch. Use node run-agent.js to prepare a fresh CV.');
  const pdf=path.join(__dirname,'CV',safeName(job.company),safeName(job.title),'Apurva_Singh_CV.pdf');
  if(!fs.existsSync(pdf)||fs.statSync(pdf).size<1000||
     !Number.isFinite(Date.parse(job.extractedAt))||
     fs.statSync(pdf).mtimeMs<Date.parse(job.extractedAt)-2000||
     fs.statSync(path.join(__dirname,'cv_audit.json')).mtimeMs<Date.parse(job.extractedAt)-2000)
    stop('Prepared CV/audit missing or stale. Use node run-agent.js to prepare a fresh CV.');
  return pdf;
}

async function openApplication(initial,{easyOnly=false}={}) {
  return withBrowser(async browser => {
    const ctx = browser.contexts()[0];
    const page = ctx?.pages().at(-1);
    if (!page || jobId(page.url()) !== initial.id) stop('Active job changed before Apply.');

    // Positive form detection; never equate an Easy Apply button click with
    // successful entry into an application. No fields touched by inspection.
    async function easyFormReady(){return (await inspectEasyApply(page,initial.company)).ready;}
    async function waitForEasyForm(ms=20000){
      const until=Date.now()+ms;
      while(Date.now()<until){
        const state=await inspectEasyApply(page,initial.company);
        if(state.ready)return true;
        if(state.blockers?.length)return false;
        await page.waitForTimeout(400);
      }
      return false;
    }

    const initialEasyState=await inspectEasyApply(page,initial.company);
    if (initialEasyState.ready) {
      console.log('Existing Easy Apply form detected.');
      return 'easy';
    }
    if (initialEasyState.dialogs?.some(d=>d.modal)) {
      console.log('EASY APPLY DIAGNOSTIC:',JSON.stringify(initialEasyState,null,2));
      stop('A visible LinkedIn dialog is open, but it is not a verified Easy Apply form. Resolve/inspect it manually; no additional click attempted.');
    }
    const easy = page.getByRole('button', { name: /^Easy Apply(?:\s|$)/i });
    for (let i = 0; i < await easy.count(); i++) {
      const b = easy.nth(i);
      if (await b.isVisible().catch(() => false) && await b.isEnabled().catch(() => false)) {
        await b.click();
        if (await waitForEasyForm(15000)) {
          console.log('Easy Apply form detected after opening.');
          return 'easy';
        }
        const diagnosis=await inspectEasyApply(page,initial.company);
        console.log('EASY APPLY DIAGNOSTIC:',JSON.stringify(diagnosis,null,2));
        stop('Easy Apply clicked, but no application form was verified. Run node run-agent.js --diagnose-easy; do NOT blindly run apply.js.');
      }
    }
    if(easyOnly)stop('No visible Easy Apply form/button on prepared job. No external Apply button clicked.');
    // External application: only click LinkedIn Apply; never submit on portal.
    const apply = page.getByRole('button', { name: /^Apply(?:\s|$)/i });
    const applyLinks = page.getByRole('link', { name: /^Apply(?:\s|$)/i });
    let control = null;
    for (const loc of [apply, applyLinks]) {
      for (let i = 0; i < await loc.count(); i++) {
        const item = loc.nth(i);
        if (await item.isVisible().catch(() => false) && await item.isEnabled().catch(() => false)) { control = item; break; }
      }
      if (control) break;
    }
    if (!control) stop('No visible Easy Apply or external Apply control found. No submission attempted.');
    const before = new Set(ctx.pages());
    const oldUrl = page.url();
    console.log('Opening company careers portal from LinkedIn Apply...');
    await control.click();
    let destination = null;
    for (let attempt = 0; attempt < 30; attempt++) {
      const opened = ctx.pages().filter(p => !before.has(p));
      destination = opened.at(-1) || (page.url() !== oldUrl ? page : null);
      if (destination && destination.url() !== 'about:blank') break;
      await page.waitForTimeout(500);
    }
    if (!destination) stop('Apply clicked, but destination tab was not detected. Check browser pop-up blocker.');
    await destination.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
    console.log('EXTERNAL APPLICATION OPENED:', destination.url());
    const saved = loadJobContext(initial.contextId);
    assertJobIdentity(saved, { company: initial.company, title: initial.title });
    const bound = bindPortal(saved, destination.url());
    saveJobContext(bound);
    console.log('JOB CONTEXT SAVED:', bound.id, '| portal:', bound.portalUrl);
    console.log('CV READY:', path.join('CV', safeName(initial.company), safeName(initial.title), 'Apurva_Singh_CV.pdf'));
    console.log('STOPPED: External portals require portal-specific form support. No submission attempted.');
    return 'external';
  });
}

(async () => {
  // Both modes preserve local job/CV files and do not call the model.
  if(process.argv.includes('--diagnose-easy')||process.argv.includes('--resume-easy')){
    const resume=process.argv.includes('--resume-easy');
    const local=['current_job.json','tailored_cv.json','cv_audit.json'];
    if(local.some(x=>!fs.existsSync(path.join(__dirname,x))))
      stop('No prepared job and CV found. Use node run-agent.js for a fresh job.');
    const job=JSON.parse(fs.readFileSync('current_job.json','utf8'));
    const tailored=JSON.parse(fs.readFileSync('tailored_cv.json','utf8'));
    const audit=JSON.parse(fs.readFileSync('cv_audit.json','utf8'));
    const current=await withBrowser(async browser=>{
      const ctx=browser.contexts()[0];
      const page=ctx?.pages().filter(p=>!p.isClosed()).at(-1);
      if(!page)stop('No browser tab open.');
      const info=await inspectEasyApply(page,job.company);
      info.otherOpenTabs=ctx.pages().filter(p=>!p.isClosed()&&p!==page).map(p=>({
        title:'(see selected tab only)',url:(()=>{try{const u=new URL(p.url());return u.origin+u.pathname}catch{return 'unknown'}})()
      })).slice(0,10);
      return {info,title:await page.title(),url:page.url()};
    });
    const pdf=verifyPreparedLinkedInJob(job,current.title,current.url,tailored,audit);
    console.log('PREPARED JOB VERIFIED:',job.company,'|',job.title,'|',jobId(job.url));
    console.log('CV VERIFIED:',pdf);
    if(!resume){
      console.log('READ-ONLY EASY APPLY DIAGNOSTIC:',JSON.stringify(current.info,null,2));
      console.log('NO AI CALLS, FORM CHANGES OR SUBMIT INTERACTIONS.');
      return;
    }
    const initial={id:jobId(job.url),title:job.title,company:job.company,url:job.url};
    const mode=await openApplication(initial,{easyOnly:true});
    if(mode!=='easy')stop('No verified Easy Apply form. No application fields changed.');
    console.log('Resuming same prepared Easy Apply without CV regeneration.');
    run('apply.js');
    return;
  }
  console.log('\n=== SINGLE-COMMAND JOB AGENT v12.2 (SAFE MODE) ===');
  const initial = await selectJobPage();
  for (const file of ['current_job.json', 'tailored_cv.json', 'cv_audit.json']) if (fs.existsSync(file)) fs.unlinkSync(file);
  run('extract-jd.js');
  const job = JSON.parse(fs.readFileSync('current_job.json', 'utf8'));
  if (jobId(job.url) !== initial.id || norm(job.title) !== norm(initial.title) || norm(job.company) !== norm(initial.company) || String(job.description || '').trim().length < 100) stop('Extracted job/JD mismatch. No CV created.');
  console.log('JOB VERIFIED:', job.company, '|', job.title);
  // Capture the immutable source JD BEFORE clicking Apply, even when the portal opens in a new tab.
  const context = createJobContext({ source: 'LinkedIn', sourceUrl: job.url, sourceJobId: initial.id,
    company: job.company, title: job.title, description: job.description });
  saveJobContext(context);
  initial.contextId = context.id;
  console.log('PERSISTED SOURCE JD:', context.id, '| SHA256:', context.jdSha256);
  run('tailor-cv.js');
  const tailored = JSON.parse(fs.readFileSync('tailored_cv.json', 'utf8'));
  if (norm(tailored.target?.company) !== norm(job.company) || norm(tailored.target?.role) !== norm(job.title)) stop('Tailored CV target mismatch.');
  run('audit-cv.js');
  if (JSON.parse(fs.readFileSync('cv_audit.json', 'utf8')).status !== 'PASS') stop('Factual CV audit failed.');
  run('validate-cv.js');
  run('generate-cv.js'); // DO NOT modify the existing PDF generator.
  const pdf = path.join(__dirname, 'CV', safeName(job.company), safeName(job.title), 'Apurva_Singh_CV.pdf');
  if (!fs.existsSync(pdf) || fs.statSync(pdf).size < 1000 || fs.statSync(pdf).mtimeMs < Date.parse(job.extractedAt) - 2000) stop('Fresh PDF missing or stale.');
  console.log('VERIFIED CV:', pdf);
  await verifyCurrentJob(initial);
  const mode = await openApplication(initial);
  if (mode === 'easy') {
    console.log('Starting safe Easy Apply automation. Final Submit will NEVER be clicked.');
    run('apply.js');
  }
})().catch(err => { console.error('\nSTOPPED:', err.message); process.exitCode = 1; });
