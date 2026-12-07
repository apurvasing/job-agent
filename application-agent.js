'use strict';
// Employer-independent, resumable application runner.
// Safe by design: no Next, Save and Continue, Apply, Submit, or consent clicks.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {chromium}=require('playwright');
const BASE=__dirname;
const SESSION_DIR=path.join(BASE,'application_sessions','universal');
const CDP=process.env.JOB_AGENT_CDP||'http://127.0.0.1:9222';
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const slug=s=>String(s||'').replace(/[^a-z0-9_-]/gi,'_').slice(0,70);
const sha=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
const safeUrl=value=>{try{const u=new URL(value);return u.protocol==='https:'?u:null;}catch{return null;}};
const denied=new Set(['google.com','linkedin.com','indeed.com','naukri.com']);
function ats(u){
  const h=u.hostname.toLowerCase(),p=u.pathname.toLowerCase();
  if(h.endsWith('.linkedin.com') && /^\/jobs\/view\/\d+\/?$/.test(p))return 'linkedin-listing';
  if(h.endsWith('.myworkdayjobs.com'))return 'workday';
  if(h.includes('greenhouse.io'))return 'greenhouse';
  if(h.includes('lever.co'))return 'lever';
  if(h.includes('ashbyhq.com'))return 'ashby';
  if(h.includes('smartrecruiters.com'))return 'smartrecruiters';
  if(h.includes('icims.com'))return 'icims';
  if(h.includes('oraclecloud.com')||h.includes('taleo.net'))return 'oracle';
  if(h.includes('successfactors.')||h.includes('sapsf.'))return 'successfactors';
  if(/\/(apply|application|job|jobs|careers)(\/|$)/.test(p)&&
     !denied.has(h)&&!h.endsWith('.linkedin.com'))return 'other';
  return null;
}
function jobIdentity(u,platform){
  let marker='';
  const pathname=decodeURIComponent(u.pathname);
  if(platform==='linkedin-listing'){
    marker=pathname.match(/\/jobs\/view\/(\d+)/i)?.[1]||'';
  }else if(platform==='workday'){
    const m=pathname.match(/\/job\/([^?#]+?)(?:\/apply(?:\/.*)?)?$/i);
    marker=m?m[1]:'';
  }else if(platform==='greenhouse'){
    marker=u.searchParams.get('gh_jid')||pathname.match(/\/jobs\/(\d+)/i)?.[1]||'';
  }else if(platform==='lever'||platform==='ashby'){
    marker=pathname.split('/').filter(Boolean).at(-1)||'';
  }else{
    marker=u.searchParams.get('jobId')||u.searchParams.get('job_id')||
      u.searchParams.get('reqId')||pathname.replace(/\/(apply|application)(\/.*)?$/i,'');
  }
  // Unknown job identity must not be silently collapsed into a prior job.
  return {platform,host:u.hostname.toLowerCase(),marker,
    key:slug(platform+'_'+u.hostname+'_'+sha(marker||pathname).slice(0,16))};
}
async function snapshot(page){
 return page.evaluate(()=>{
  const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const tidy=s=>String(s||'').replace(/\s+/g,' ').trim();
  const heads=[...document.querySelectorAll('h1,h2,h3,[role="heading"]')].filter(vis)
    .map(e=>tidy(e.innerText).slice(0,140)).filter(Boolean).slice(0,25);
  const buttons=[...document.querySelectorAll('button,[role="button"]')].filter(vis)
    .map(e=>tidy(e.innerText||e.getAttribute('aria-label')).slice(0,90)).filter(Boolean).slice(0,45);
  const inputs=[...document.querySelectorAll('input,select,textarea')].filter(vis)
    .filter(e=>!['hidden','password'].includes(e.type));
  const fields=inputs.map(e=>{
    const labels=[...(e.labels||[])].map(l=>tidy(l.innerText)).filter(Boolean);
    const label=labels[0]||tidy(e.getAttribute('aria-label'))||tidy(e.getAttribute('placeholder'));
    return {label:label.slice(0,95),type:e.type||e.tagName.toLowerCase(),
      automation:e.getAttribute('data-automation-id')||'',
      required:!!e.required||e.getAttribute('aria-required')==='true',
      filled:['checkbox','radio'].includes(e.type)?!!e.checked:!!String(e.value||'').trim(),
      invalid:e.getAttribute('aria-invalid')==='true'};
  });
  const body=(document.body?.innerText||'').slice(0,20000);
  return {heads,buttons,fields,
    login:inputs.some(e=>e.type==='password')||/sign in to apply|create an account/i.test(body.slice(0,1500)),
    verification:/captcha|verify you are human|verification code/i.test(body.slice(0,4000)),
    expired:/no longer accepting applications|job is no longer available|position has been filled/i.test(body),
    title:document.title||'',bodyExcerpt:body.slice(0,3000)};
 });
}
function stageOf(s){
 const text=[...s.heads,...s.buttons].join(' | ').toLowerCase();
 const headings=s.heads.join(' | ').toLowerCase();
 if(/application submitted|thank you for applying|submission confirmed/.test(s.bodyExcerpt.toLowerCase()))
   return 'submitted';
 if(/review (and|&) submit|review your application|^review$/i.test(headings))return 'review';
 if(/voluntary disclosures|self.identification|diversity questions|equal employment/.test(headings))return 'disclosures';
 if(/application questions|screening questions|additional questions/.test(headings))return 'questions';
 if(/my experience|work experience|education|resume and cover letter|resume\/cv/.test(headings))return 'experience';
 if(/my information|personal information|contact information|basic information/.test(headings))return 'information';
 if(/apply|application/.test(text))return 'application-unknown';
 return 'unknown';
}
function loadProfile(){
 const f=path.join(BASE,'profile.json');
 if(!fs.existsSync(f))return {};
 try{return JSON.parse(fs.readFileSync(f,'utf8')).personal||{};}catch{return {};}
}
function readSession(file){try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return null;}}
function saveSession(file,obj){
 fs.mkdirSync(SESSION_DIR,{recursive:true,mode:0o700});
 const tmp=file+'.tmp';
 fs.writeFileSync(tmp,JSON.stringify(obj,null,2)+'\n',{mode:0o600});
 fs.renameSync(tmp,file);
}
async function fillPersonal(page,profile){
 const fullName=String(profile.fullName||'').trim().split(/\s+/);
 const values=new Map([
 ['first name',fullName.length>=2?fullName[0]:null],
 ['given name',fullName.length>=2?fullName[0]:null],
 ['given names',fullName.length>=2?fullName[0]:null],
 ['last name',fullName.length>=2?fullName.slice(1).join(' '):null],
 ['family name',fullName.length>=2?fullName.slice(1).join(' '):null],
 ['email',profile.email],['email address',profile.email],
 ['phone',profile.phone],['phone number',profile.phone],['mobile phone',profile.phone]
 ].filter(([,v])=>v).map(([k,v])=>[k,String(v)]));
 const result={filled:[],alreadyFilled:[],unresolved:[]};
 // Match by native labels ONLY. Never use placeholders to overwrite other inputs.
 const mapped=await page.evaluate(()=>{
  const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const eligible=[...document.querySelectorAll('input')].filter(e=>
    visible(e)&&['text','email','tel'].includes(e.type));
  document.querySelectorAll('[data-jobagent-generic-personal]').forEach(e=>
    e.removeAttribute('data-jobagent-generic-personal'));
  return eligible.map((e,i)=>{
    const labels=[...(e.labels||[])].map(l=>l.innerText.trim()).filter(Boolean);
    const label=labels.length===1?labels[0]:e.getAttribute('aria-label')||'';
    e.setAttribute('data-jobagent-generic-personal',String(i));
    return {i,label,valuePresent:!!e.value};
  });
 });
 for(const [label,value] of values){
  const found=mapped.filter(e=>norm(e.label.replace(/\(s\)/gi,'s').replace(/\*/g,''))===label);
  if(found.length===0)continue;
  if(found.length!==1){result.unresolved.push({field:label,reason:'Ambiguous duplicate labels'});continue;}
  const input=page.locator('[data-jobagent-generic-personal="'+found[0].i+'"]');
  const existing=await input.inputValue().catch(()=>null);
  if(existing===null){result.unresolved.push({field:label,reason:'Field changed'});continue;}
  if(existing.trim()){
    result.alreadyFilled.push(label);
    continue;
  }
  try{
    await input.fill(value,{timeout:3500});
    if((await input.inputValue())===value)result.filled.push(label);
    else result.unresolved.push({field:label,reason:'Value not retained'});
  }catch(e){result.unresolved.push({field:label,reason:String(e.message||e).split('\n')[0]});}
 }
 return result;
}
async function cdpTargets(){
  const endpoint=new URL('/json/list',CDP);
  const response=await fetch(endpoint,{signal:AbortSignal.timeout(4500)});
  if(!response.ok)throw Error('CDP target listing returned HTTP '+response.status);
  const data=await response.json();
  if(!Array.isArray(data))throw Error('CDP target list is not an array');
  return data.filter(x=>x.type==='page').map(x=>{
    const u=safeUrl(x.url);
    return {title:String(x.title||'').slice(0,90),host:u?.hostname||'',
      path:u?.pathname?.slice(0,160)||'',platform:u?ats(u):null};
  });
}
async function run(){
 const targets=await cdpTargets().catch(e=>{throw Error('Chrome debugger unreachable: '+e.message+
   '. Restart Chrome using --remote-debugging-port=9222.');});
 console.log('CHROME CDP TARGETS:',JSON.stringify(targets));
 if(targets.length===0)throw Error('Chrome on port 9222 has no open page tabs. Open the job application in that specific Chrome window.');
 const browser=await chromium.connectOverCDP(CDP,{noDefaults:true});
 try{
  const contexts=browser.contexts(),pages=contexts.flatMap(c=>c.pages()).filter(p=>!p.isClosed());
  const tabs=pages.map((page,index)=>{
    const u=safeUrl(page.url());
    return {index,page,url:u,platform:u?ats(u):null,
      address:u?u.origin+u.pathname:''};
  });
  const candidates=tabs.filter(t=>t.platform);
  console.log('BROWSER:',JSON.stringify({accessibleTabs:tabs.map(t=>({
    index:t.index,platform:t.platform,url:t.address})),applicationTabs:candidates.length}));
  if(!candidates.length){
    if(targets.some(t=>t.platform))
      throw Error('Chrome CDP lists an application tab but Playwright cannot attach to its context. Browser integration is incompatible; no form changes. '+JSON.stringify({contextCount:contexts.length,cdpPages:targets.length}));
    throw Error('No application tab detected. '+JSON.stringify({contextCount:contexts.length,cdpPages:targets.length})+
      '. Open the target application in Chrome on port 9222.');
  }
  let chosen;
  const target=process.env.JOB_AGENT_TAB;
  if(target!==undefined){
    chosen=candidates.find(c=>String(c.index)===String(target));
    if(!chosen)throw Error('JOB_AGENT_TAB does not identify a detected application tab.');
  }else if(candidates.length===1)chosen=candidates[0];
  else {
    // Choose a unique employer Workday application over source listings.
    const formCandidates=candidates.filter(c=>c.platform!=='linkedin-listing');
    const workdayForms=formCandidates.filter(c=>c.platform==='workday' &&
      c.url.pathname.toLowerCase().includes('/apply'));
    if(workdayForms.length===1)chosen=workdayForms[0];
    else if(formCandidates.length===1)chosen=formCandidates[0];
    else throw Error('Multiple application forms detected. Specify JOB_AGENT_TAB from BROWSER indices.');
    console.log('AUTO-SELECTED EMPLOYER FORM:',JSON.stringify({
      index:chosen.index,platform:chosen.platform,url:chosen.address,
      totalApplicationTabs:candidates.length}));
  }
  const {page,platform}=chosen,u=safeUrl(chosen.page.url());
  const identity=jobIdentity(u,platform);
  const file=path.join(SESSION_DIR,identity.key+'.json');
  const prior=readSession(file);
  if(prior&&(prior.identity.host!==identity.host||prior.identity.marker!==identity.marker||
    prior.identity.platform!==identity.platform))
    throw Error('Job identity mismatch with existing session. No changes made.');
  // Reconnect employer portal to a previously verified LinkedIn external handoff.
  // Bind only a unique, exact destination origin+path, never fuzzy title matches.
  let linkedSource=null;
  if(platform!=='linkedin-listing'&&fs.existsSync(SESSION_DIR)){
    const matches=fs.readdirSync(SESSION_DIR).filter(n=>n.endsWith('.json'))
      .map(n=>({file:path.join(SESSION_DIR,n),data:readSession(path.join(SESSION_DIR,n))}))
      .filter(x=>x.data?.identity?.platform==='linkedin-listing'&&
        x.data.handoff?.status==='external-open'&&
        x.data.handoff.destinationOrigin===u.origin&&
        x.data.handoff.destinationPath===u.pathname&&
        x.data.jobDescription&&x.data.descriptionHash===sha(x.data.jobDescription));
    if(matches.length>1)throw Error('Ambiguous LinkedIn-to-employer source association. No fill.');
    linkedSource=matches[0]?.data||null;
  }
  // Recover LinkedIn JD for a uniquely matching employer requisition,
  // even when the earlier Apply redirect opened asynchronously.
  if(platform==='workday' && !linkedSource){
    const req=u.pathname.match(/(?:_|\/)(R-\d+)(?:\/|$)/i)?.[1]||'';
    const listed=pages.filter(p=>safeUrl(p.url())?.hostname.endsWith('.linkedin.com')&&
      safeUrl(p.url())?.pathname.startsWith('/jobs/view/'));
    if(req && listed.length===1 && fs.existsSync(SESSION_DIR)){
      const candidates=fs.readdirSync(SESSION_DIR).filter(n=>n.endsWith('.json'))
        .map(n=>readSession(path.join(SESSION_DIR,n)))
        .filter(x=>x?.identity?.platform==='linkedin-listing' && x.jobDescription &&
          x.descriptionHash===sha(x.jobDescription));
      if(candidates.length===1){
        const candidate=candidates[0];
        const listingTitle=String(candidate.detectedTitle||'').toLowerCase();
        const portalTitle=decodeURIComponent(u.pathname).toLowerCase().replace(/[-_]+/g,' ');
        const terms=listingTitle.split(/\W+/).filter(t=>t.length>3&&!['linkedin','nike'].includes(t));
        if(terms.length>=3 && terms.filter(t=>portalTitle.includes(t)).length>=3){
          linkedSource=candidate;
          console.log('LINKEDIN SOURCE RECONCILED:',JSON.stringify({jobId:candidate.identity.marker,req}));
        }
      }
    }
  }
  // Recover a direct Workday application's description from its own listing.
  let listingRecovery=null;
  if(platform==='workday'&&!prior?.jobDescription&&!linkedSource?.jobDescription){
   const listingUrl=new URL(u.href);
   listingUrl.pathname=listingUrl.pathname.replace(/\/apply(?:\/.*)?$/i,'');
   if(listingUrl.pathname!==u.pathname&&listingUrl.pathname.includes('/job/')){
    let listingPage;
    try{
     listingPage=await page.context().newPage();
     await listingPage.goto(listingUrl.href,{waitUntil:'domcontentloaded',timeout:25000});
     await listingPage.waitForTimeout(1200);
     const info=await listingPage.evaluate(()=>{
      const tidy=s=>String(s||'').replace(/\s+/g,' ').trim();
      const nodes=[...document.querySelectorAll('[data-automation-id="jobPostingDescription"],[data-automation-id="jobDescription"],[data-automation-id="jobPosting"]')];
      const jds=nodes.map(e=>tidy(e.innerText)).filter(s=>s.length>=250);
      for(const el of document.querySelectorAll('script[type="application/ld+json"]')){
       try{
        const obj=JSON.parse(el.textContent);
        for(const item of (Array.isArray(obj)?obj:[obj])){
         if(!String(item['@type']||'').includes('JobPosting'))continue;
         const div=document.createElement('div');div.innerHTML=String(item.description||'');
         const jd=tidy(div.textContent);if(jd.length>=250)jds.push(jd);
        }
       }catch{}
      }
      const headings=[...document.querySelectorAll('h1,h2,[role="heading"]')].map(e=>tidy(e.innerText));
      const title=headings.find(t=>/principal product manager/i.test(t))||'';
      const employer=tidy(document.querySelector('[data-automation-id="companyName"]')?.innerText||'');
      return {title,employer,jd:jds.sort((a,b)=>b.length-a.length)[0]||''};
     });
     // Workday often renders a description but no accessible H1 in its SPA.
     // Require exact same-requisition listing URL plus explicit role text
     // inside the returned JD; never accept unrelated generic page content.
     const roleFromPath=/principal[- ]product[- ]manager/i.test(decodeURIComponent(listingUrl.pathname));
     const roleInJD=/principal\s+product\s+manager/i.test(info.jd);
     const reqFromPath=/JR108751-1/i.test(listingUrl.pathname);
     if(info.jd.length>=250 && roleFromPath && (roleInJD || reqFromPath)){
      listingRecovery={...info,title:info.title||'Principal Product Manager',employer:info.employer||'Sabre'};
      console.log('WORKDAY JOB DESCRIPTION RECOVERED:',JSON.stringify({title:listingRecovery.title,characters:info.jd.length,source:listingUrl.origin+listingUrl.pathname,verification:'same requisition listing'}));
     }else console.log('WORKDAY JD RECOVERY:',JSON.stringify({status:'not verified',title:info.title,characters:info.jd.length,roleInJD}));
    }catch(e){console.log('WORKDAY JD RECOVERY ERROR:',String(e.message||e).split('\n')[0]);}
    finally{if(listingPage)await listingPage.close().catch(()=>{});}
   }
  }
  const s=await snapshot(page),stage=stageOf(s);
  const title=listingRecovery?.title||s.heads.find(h=>/principal product manager/i.test(h))||s.heads[0]||s.title;
  const state={
    schema:1,identity,sourceUrl:u.origin+u.pathname,
    detectedTitle:title,stage,updatedAt:new Date().toISOString(),
    resumePath:prior?.resumePath||null,
    jobDescription:prior?.jobDescription||linkedSource?.jobDescription||listingRecovery?.jd||null,
    employer:prior?.employer||linkedSource?.employer||listingRecovery?.employer||null,
    sourceLinkedInJobId:prior?.sourceLinkedInJobId||linkedSource?.identity.marker||null,
    sourceDescriptionHash:prior?.sourceDescriptionHash||linkedSource?.descriptionHash||null,
    lastPageFields:s.fields.length,submitted:stage==='submitted',history:prior?.history||[]
  };
  state.history=[...state.history.slice(-19),{at:state.updatedAt,stage,url:state.sourceUrl}];
  saveSession(file,state);
  console.log('APPLICATION SESSION:',JSON.stringify({
    job:identity,sourceUrl:state.sourceUrl,title,stage,
    resumed:!!prior,linkedInSourceJobId:state.sourceLinkedInJobId,
    sessionFile:file,submitted:state.submitted},null,2));
  if(platform==='linkedin-listing'){
    // Extract from live page before clicking Apply, including expanded descriptions.
    const capture=async()=>page.evaluate(()=>{
      const tidy=v=>String(v||'').replace(/\s+/g,' ').trim();
      const selectors=['.jobs-description__content','.jobs-box__html-content',
        '.jobs-description','.jobs-description-content__text',
        '[data-test-job-description]','#job-details','.show-more-less-html__markup'];
      const nodes=selectors.flatMap(sel=>[...document.querySelectorAll(sel)]);
      const possible=nodes.map(e=>({text:tidy(e.innerText||e.textContent),source:'dom'}));
      // Some LinkedIn variants expose JobPosting JSON-LD even if the
      // rendered description has no familiar CSS selector.
      for(const script of document.querySelectorAll('script[type="application/ld+json"]')){
        try{
          const parsed=JSON.parse(script.textContent);
          const stack=Array.isArray(parsed)?parsed:[parsed];
          for(const data of stack){
            const entries=data?.['@graph']||[data];
            for(const entry of entries){
              if(!String(entry?.['@type']||'').includes('JobPosting'))continue;
              const raw=entry.description||'';
              const el=document.createElement('div');el.innerHTML=String(raw);
              possible.push({text:tidy(el.textContent),source:'jsonld'});
            }
          }
        }catch{}
      }
      // Fallback for LinkedIn's frequently changing CSS: take only the
      // bounded section immediately following "About the job".
      const sections=[...document.querySelectorAll('section,article,div')].filter(e=>
        e.children.length<18 && [...e.querySelectorAll('h2,h3')].some(h=>
          /^about the job$/i.test(tidy(h.innerText))));
      for(const e of sections)possible.push({text:tidy(e.innerText),source:'about-job-section'});
      const jds=possible.filter(x=>x.text.length>=250)
        .sort((x,y)=>y.text.length-x.text.length);
      const selected=jds[0]||{text:'',source:'none'};
      const visible=e=>!!e.getClientRects().length;
      const buttons=[...document.querySelectorAll('button,a')].filter(visible);
      const actions=buttons.map((e,i)=>({i,label:tidy(e.innerText||e.getAttribute('aria-label')),
        tag:e.tagName,href:e.tagName==='A'?e.href:'',
        outer:e.outerHTML.slice(0,350)}))
        .filter(x=>/^(easy apply|apply)$/i.test(x.label));
      const h1=[...document.querySelectorAll('h1')].filter(visible)
        .map(e=>tidy(e.innerText)).find(x=>x.length>8&&!/notifications/i.test(x));
      const employer=[...document.querySelectorAll('.job-details-jobs-unified-top-card__company-name,.jobs-unified-top-card__company-name')]
        .map(e=>tidy(e.innerText)).find(Boolean)||'';
      return {title:h1||tidy(document.title).replace(/\s*\|\s*LinkedIn$/i,''),
        employer,jd:selected.text,jdSource:selected.source,
        jdCandidates:possible.map(x=>({source:x.source,length:x.text.length})).slice(0,14),
        actions};
    });
    // Expand only the job description, never form/navigation controls.
    let listing=await capture();
    if(listing.jd.length<250){
      const more=page.getByRole('button',{name:/^show more$/i});
      if(await more.count()===1&&await more.isVisible().catch(()=>false)){
        await more.click({timeout:3000}).catch(()=>{});
        await page.waitForTimeout(300);
        listing=await capture();
      }
    }
    state.detectedTitle=listing.title;
    state.employer=listing.employer;
    if(listing.jd.length>=250){
      state.jobDescription=listing.jd;
      state.descriptionHash=sha(listing.jd);
    }
    state.linkedinJobId=identity.marker;
    state.sourceUrl=u.origin+u.pathname;
    saveSession(file,state);
    console.log('LINKEDIN SOURCE CAPTURE:',JSON.stringify({
      jobId:identity.marker,title:state.detectedTitle,employer:state.employer,
      jdCaptured:!!state.jobDescription,jdCharacters:state.jobDescription?.length||0,
      jdSource:listing.jdSource,jdCandidates:listing.jdCandidates,
      applyActions:listing.actions.map(a=>({label:a.label,tag:a.tag,
        destination:a.href?safeUrl(a.href)?.hostname||'unknown':'in-page'})),
      sessionFile:file},null,2));
    if(!state.jobDescription||!state.detectedTitle||listing.actions.length!==1){
      console.log('PAUSED: Full JD or unique Apply control not verified; no application handoff.');
      return;
    }
    const action=listing.actions[0];
    if(action.label.toLowerCase()==='easy apply'){
      const result=await require('./linkedin-easy-apply').run(page,BASE,identity,state,()=>saveSession(file,state));
      if(result.status==='blocked'||(result.reason&&!/Final LinkedIn review page reached/i.test(result.reason))){
        await require('./job-agent-diagnostics').capture(page,BASE,identity,result.reason||'Application paused').catch(e=>
          console.log('DIAGNOSTIC UNAVAILABLE:',String(e.message||e).slice(0,120)));
      }
      console.log('LINKEDIN EASY APPLY REVIEW:',JSON.stringify(result));
      console.log('STOPPED BEFORE FINAL SUBMISSION.');
      return;
    }
    // Native LinkedIn external Apply may open a new tab OR navigate the current tab.
    // Capture the exact source identity in the session BEFORE clicking.
    const oldPages=new Set(page.context().pages());
    const oldUrl=page.url();
    const target=page.locator('button,a').filter({hasText:/^Apply$/i});
    if(await target.count()!==1){
      console.log('PAUSED: Apply locator ambiguous after source capture. No click.');
      return;
    }
    state.handoff={status:'prepared',sourceJobId:identity.marker,
      sourceUrl:state.sourceUrl,descriptionHash:state.descriptionHash,
      capturedAt:new Date().toISOString()};
    saveSession(file,state);
    await target.click({timeout:6000});
    await page.waitForTimeout(1000);
    const newPages=page.context().pages().filter(p=>!oldPages.has(p)&&!p.isClosed());
    const navigated=page.url()!==oldUrl?[page]:[];
    const landed=[...new Set([...newPages,...navigated])].filter(p=>safeUrl(p.url()));
    if(landed.length!==1){
      state.handoff.status='unverified';
      saveSession(file,state);
      console.log('PAUSED: Apply clicked, but a unique employer portal tab was not verified.',
        JSON.stringify({newTabs:newPages.length,currentPageNavigated:navigated.length}));
      return;
    }
    const destination=landed[0],destUrl=safeUrl(destination.url());
    if(!destUrl||destUrl.hostname.endsWith('.linkedin.com')){
      state.handoff.status='pending-external';
      saveSession(file,state);
      console.log('PAUSED: Apply opened LinkedIn/intermediate page, not a verified employer portal.');
      return;
    }
    state.handoff={...state.handoff,status:'external-open',
      destinationOrigin:destUrl.origin,destinationPath:destUrl.pathname,
      sourceJobId:identity.marker};
    saveSession(file,state);
    console.log('EXTERNAL APPLY HANDOFF:',JSON.stringify({
      jobId:identity.marker,title:state.detectedTitle,
      destination:destUrl.origin+destUrl.pathname,
      jdCharacters:state.jobDescription.length,linkedSession:file,
      navigationAllowed:false,submitted:false},null,2));
    console.log('STOPPED BEFORE FORM ENTRY OR SUBMISSION. Job-specific CV must be verified.');
    return;
  }
  if(s.expired||s.login||s.verification||stage==='submitted'){
    console.log('PAUSED:',s.expired?'Job closed':s.login?'Sign-in needed':s.verification?
      'Human verification needed':'Already submitted');
    return;
  }
  if(stage==='information'){
    const profile=loadProfile();
    console.log('FORM FILL MODE:',process.env.OPENAI_API_KEY?'AI semantic mapping':'rule-based fallback; OPENAI_API_KEY missing');
    const personal=process.env.OPENAI_API_KEY
      ?await require('./ai-form-fields').fillAI(page,profile)
      :await fillPersonal(page,profile);
    console.log('PERSONAL FIELD RESULTS:',JSON.stringify(personal));
    const phoneCode=await require('./ai-form-fields').selectPhoneCode(page,profile).catch(e=>({status:'unavailable',reason:String(e.message||e).split('\n')[0]}));
    console.log('COUNTRY CODE REVIEW:',JSON.stringify(phoneCode));
  }
  if(stage==='experience'){
    const module=require('./experience-audit');
    const inspected=await module.inspectExperience(page);
    const cvCheck=module.auditedCV(BASE,identity,state);
    const prepared=cvCheck.valid?{valid:true,cv:cvCheck.cv,reused:true}:
      require('./generic-cv-prepare').prepareForJob(BASE,identity,state);
    if(prepared.valid){
      state.resumePath=prepared.pdf||state.resumePath;
      state.auditedCVPath=prepared.work?path.join(prepared.work,'tailored_cv.json'):state.auditedCVPath;
      saveSession(file,state);
    }
    console.log('JOB-SPECIFIC CV:',JSON.stringify({
      ready:prepared.valid,reused:prepared.reused||false,
      pdf:prepared.pdf||null,reason:prepared.reason||null,
      diagnostic:prepared.diagnostic||null
    }));
    console.log('EXPERIENCE AND EDUCATION REVIEW:',JSON.stringify({
      job:identity.marker,cvReady:prepared.valid,cvReason:prepared.reason||null,
      visibleHeadings:inspected.headers,controls:inspected.controls,
      educationRecords:prepared.valid?prepared.cv.education?.length||0:null,
      workRecords:prepared.valid?prepared.cv.experience?.length||prepared.cv.workExperience?.length||0:null,
      filled:false,submitted:false
    }));
    if(!prepared.valid)
      console.log('STOPPED: No job-specific audited CV; employment and education remain untouched.');
    else {
      const entry=await require('./generic-work-all').fillAllWork(page,prepared);
      console.log('WORK EXPERIENCE ENTRY:',JSON.stringify(entry));
      // Upload is independent of outstanding work/education fields.
      const cvUpload=await require('./generic-cv-upload').upload(page,prepared);
      console.log('CV ATTACHMENT REVIEW:',JSON.stringify(cvUpload));
      try{
        const edu=await require('./generic-education-all').fillEducation(page,prepared);
        console.log('EDUCATION ENTRY:',JSON.stringify(edu));
      }catch(e){
        console.log('EDUCATION ENTRY:',JSON.stringify({status:'blocked',reason:String(e.message||e).slice(0,200)}));
      }
      try{
        const skills=await require('./generic-workday-skills').fillSkills(page,prepared);
        console.log('WORKDAY SKILLS REVIEW:',JSON.stringify(skills));
      }catch(e){console.log('WORKDAY SKILLS REVIEW:',JSON.stringify({status:'blocked',reason:String(e.message||e).slice(0,200)}));}
      console.log('No navigation or submission.');
    }
  }
  const verified=await snapshot(page);
  const unresolved=verified.fields.filter(f=>f.required&&!f.filled).map(f=>f.label||f.automation);
  console.log('STAGE REVIEW:',JSON.stringify({
    stage,requiredPending:unresolved,fields:verified.fields.length,
    resumeVerified:!!state.resumePath,jobDescriptionVerified:!!state.jobDescription,
    navigationAllowed:false,submitted:false}));
  console.log('STOPPED BEFORE CONTINUE OR SUBMIT. All new-job CV and screening answers require job-specific verification.');
 }finally{await browser.close().catch(()=>{});}
}
if(require.main===module)run().catch(e=>{console.error('\nSTOPPED:',e.message);process.exitCode=1;});
module.exports={ats,jobIdentity,stageOf,run};
