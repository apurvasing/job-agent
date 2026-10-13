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
 ['last name',fullName.length>=2?fullName.slice(1).join(' '):null],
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
  const found=mapped.filter(e=>norm(e.label)===label);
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
  else throw Error('Multiple application tabs detected. Close unrelated tabs or set JOB_AGENT_TAB to the listed index.');
  const {page,platform}=chosen,u=safeUrl(chosen.page.url());
  const identity=jobIdentity(u,platform);
  const file=path.join(SESSION_DIR,identity.key+'.json');
  const prior=readSession(file);
  if(prior&&(prior.identity.host!==identity.host||prior.identity.marker!==identity.marker||
    prior.identity.platform!==identity.platform))
    throw Error('Job identity mismatch with existing session. No changes made.');
  const s=await snapshot(page),stage=stageOf(s);
  const title=s.heads[0]||s.title;
  const state={
    schema:1,identity,sourceUrl:u.origin+u.pathname,
    detectedTitle:title,stage,updatedAt:new Date().toISOString(),
    resumePath:prior?.resumePath||null,jobDescription:prior?.jobDescription||null,
    lastPageFields:s.fields.length,submitted:stage==='submitted',history:prior?.history||[]
  };
  state.history=[...state.history.slice(-19),{at:state.updatedAt,stage,url:state.sourceUrl}];
  saveSession(file,state);
  console.log('APPLICATION SESSION:',JSON.stringify({
    job:identity,sourceUrl:state.sourceUrl,title,stage,
    resumed:!!prior,sessionFile:file,submitted:state.submitted},null,2));
  if(platform==='linkedin-listing'){
    const listing=await page.evaluate(()=>{
      const tidy=s=>String(s||'').replace(/\\s+/g,' ').trim();
      const title=tidy(document.querySelector('h1')?.innerText||document.title).slice(0,240);
      const jd=[...document.querySelectorAll('.jobs-description__content,.jobs-box__html-content,[class*="jobs-description"],[data-test-job-description]')]
        .map(e=>tidy(e.innerText)).sort((a,b)=>b.length-a.length)[0]||'';
      const visible=e=>!!e.getClientRects().length;
      const actions=[...document.querySelectorAll('button,a')].filter(visible)
        .map(e=>({text:tidy(e.innerText||e.getAttribute('aria-label')),tag:e.tagName,
          href:e.tagName==='A'?e.href:''})).filter(x=>/^(easy apply|apply)$/i.test(x.text));
      return {title,jd,actions};
    });
    if(listing.jd.length>=250){
      state.jobDescription=listing.jd;
      state.descriptionHash=sha(listing.jd);
    }
    state.detectedTitle=listing.title;
    saveSession(file,state);
    console.log('LINKEDIN JOB HANDOFF:',JSON.stringify({
      jobId:identity.marker,sourceUrl:state.sourceUrl,title:listing.title,
      jdCaptured:!!state.jobDescription,jdCharacters:state.jobDescription?.length||0,
      actions:listing.actions.map(a=>({label:a.text,
        kind:a.href?'external-or-link':'in-page'})),
      sessionFile:file,submitted:false},null,2));
    console.log('PAUSED: LinkedIn listing captured. Easy Apply and external-portal handoff require a dedicated verified adapter; no buttons clicked.');
    return;
  }
  if(s.expired||s.login||s.verification||stage==='submitted'){
    console.log('PAUSED:',s.expired?'Job closed':s.login?'Sign-in needed':s.verification?
      'Human verification needed':'Already submitted');
    return;
  }
  const unresolved=s.fields.filter(f=>f.required&&!f.filled).map(f=>f.label||f.automation);
  if(stage==='information'){
    const personal=await fillPersonal(page,loadProfile());
    console.log('PERSONAL FIELD RESULTS:',JSON.stringify(personal));
  }
  console.log('STAGE REVIEW:',JSON.stringify({
    stage,requiredPending:unresolved,fields:s.fields.length,
    resumeVerified:!!state.resumePath,jobDescriptionVerified:!!state.jobDescription,
    navigationAllowed:false,submitted:false}));
  console.log('STOPPED BEFORE CONTINUE OR SUBMIT. All new-job CV and screening answers require job-specific verification.');
 }finally{await browser.close().catch(()=>{});}
}
if(require.main===module)run().catch(e=>{console.error('\nSTOPPED:',e.message);process.exitCode=1;});
module.exports={ats,jobIdentity,stageOf,run};
