'use strict';
// LinkedIn Easy Apply: job-bound, resumable, no final Submit/consent.
const fs=require('node:fs'),path=require('node:path');
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const {classifyQuestion}=require('./v2-question-policy');
const {normalizeIndianMobilePhone,verifyIndianMobileFillResult,assessIndianMobilePrefill,isIndiaPlus91Code}=require('./v2-indian-phone');
const linkedinUI=require('./linkedin-easy-apply-shared');
const pause=p=>p.waitForTimeout(550);
const MODAL_REINSPECT_ATTEMPTS=16;
const MODAL_REINSPECT_INTERVAL_MS=750;
async function humanHandoff(unresolved){return linkedinUI.humanHandoff(unresolved);}
async function scanModal(page){return linkedinUI.scanModal(page,{verification:'worker'});}
async function modal(page){return linkedinUI.modal(page,{attempts:MODAL_REINSPECT_ATTEMPTS,intervalMs:MODAL_REINSPECT_INTERVAL_MS,
 verification:'worker',pending:e=>(e.applyHeading||e.loading)&&!e.messaging});}
async function fields(root){return linkedinUI.fields(root,{verification:'v2',includeValues:true,includeSections:true,mark:true});}
async function stepSignature(page){return linkedinUI.stepSignature(page,{attempts:MODAL_REINSPECT_ATTEMPTS,intervalMs:MODAL_REINSPECT_INTERVAL_MS,
 verification:'worker',pending:e=>(e.applyHeading||e.loading)&&!e.messaging});}
async function run(page,base,identity,state,save,prepareForJob){
 if(typeof prepareForJob!=='function')return {status:'blocked',reason:'V2 isolated CV provider is required'};
 const priorCheckpoint=state.applicationCheckpoint;
 if(priorCheckpoint && (String(priorCheckpoint.jobId)!==String(identity.marker) || priorCheckpoint.submitted===true))
  return {status:'blocked',reason:'Existing application checkpoint belongs to another job or is marked submitted'};
 if(!state.jobDescription||state.descriptionHash!==require('node:crypto').createHash('sha256').update(state.jobDescription).digest('hex'))
  return {status:'blocked',reason:'Job description identity/hash not verified'};
 let opened=await modal(page);
 if(!opened.root && (opened.diagnostic||[]).some(x=>x.applyHeading&&!x.messaging)){
  console.log('EASY APPLY HEADING WITHOUT FORM:',JSON.stringify(opened.diagnostic));
  if(await humanHandoff(['LinkedIn shows the application heading but has not mounted its form. Check the current application in Chrome and press ENTER once the fields appear'])){
   opened=await modal(page);
  }
  if(!opened.root)return {status:'blocked',reason:'Application heading visible but form controls not mounted',diagnostic:opened.diagnostic||[]};
 }
 if(!opened.root){
  // LinkedIn can render an Easy Apply control in sticky headers, sidebars,
  // and recommended-job cards. Prefer the active job-details pane.
  const discovered=await page.evaluate(()=>{
   const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
   const text=e=>String(e.innerText||e.getAttribute('aria-label')||'').replace(/\s+/g,' ').trim();
   const all=[...document.querySelectorAll('button')].filter(vis).filter(e=>/^(Easy Apply|Continue application|Resume application)$/i.test(text(e)));
   const roots=['.jobs-search__job-details--container','.jobs-details','.job-details-jobs-unified-top-card',
     '.jobs-unified-top-card','main'];
   document.querySelectorAll('[data-jobagent-easy-apply-trigger]').forEach(e=>e.removeAttribute('data-jobagent-easy-apply-trigger'));
   for(const sel of roots){
    const matches=all.filter(e=>!!e.closest(sel));
    if(matches.length===1){
     matches[0].setAttribute('data-jobagent-easy-apply-trigger','1');
     return {found:true,scope:sel,total:all.length,label:text(matches[0])};
    }
   }
   if(all.length===1){
    all[0].setAttribute('data-jobagent-easy-apply-trigger','1');
    return {found:true,scope:'unique-visible',total:1,label:text(all[0])};
   }
   return {found:false,total:all.length,labels:all.map(text)};
  });
  if(!discovered.found){
   console.log('EASY APPLY LAUNCH DIAGNOSTIC:',JSON.stringify({discovery:discovered,modal:opened.diagnostic||[]}));
   if(await humanHandoff(['Open Easy Apply for the current LinkedIn job in Chrome; close any messaging overlay if necessary'])){
    const manuallyOpened=await modal(page);
    if(!manuallyOpened.root)return {status:'blocked',reason:'Easy Apply modal still not found after handoff',diagnostic:manuallyOpened.diagnostic||[]};
   }else return {status:'blocked',reason:'No unique active-job Easy Apply/Continue application button',discovery:discovered};
  }
  if(discovered.found){
   await pause(page);
   try{
    await page.locator('[data-jobagent-easy-apply-trigger="1"]').click({timeout:6000});
  }catch(e){
   // A native dialog can mount between discovery and click. Never force a
   // click through its overlay; resume the visible modal instead.
   const concurrent=await modal(page);
   if(!concurrent.root){
    console.log('EASY APPLY CLICK DIAGNOSTIC:',JSON.stringify({error:String(e.message||e).split('\\n')[0],modal:concurrent.diagnostic||[]}));
    if(!await humanHandoff(['Click Easy Apply for the current job manually in Chrome, then press ENTER']))
     return {status:'blocked',reason:'Apply click failed without a verified modal'};
   }
  }
  }
  await pause(page);
 }
 let check=await modal(page);
 if(!check.root){
  // Distinguish a failed launch from a detector miss. Do not click Apply
  // again blindly; let the user open/repair the current form once.
  console.log('EASY APPLY MODAL DIAGNOSTIC:',JSON.stringify({reason:check.reason,evidence:check.diagnostic||[]}));
  if(await humanHandoff(['Open or reveal the Easy Apply form for this job in Chrome, then press ENTER'])){
   check=await modal(page);
  }
  if(!check.root)return {status:'blocked',reason:check.reason,diagnostic:check.diagnostic||[]};
 }
 const root=check.root;
 const heading=await root.innerText();
 if(/application submitted|application sent/i.test(heading))return {status:'blocked',reason:'Already submitted'};
 console.log('EASY APPLY MODAL VERIFIED:',JSON.stringify({jobId:identity.marker,heading:heading.slice(0,100)}));
 const dialogEmployer=heading.match(/^Apply to\s+([^\r\n]+)/im)?.[1]?.trim()||'';
 if(!state.employer && dialogEmployer){state.employer=dialogEmployer;save();}
 if(!state.employer)return {status:'blocked',reason:'Employer identity not verified'};
 const suffix=' | '+state.employer;
 const roleTitle=String(state.detectedTitle||'').endsWith(suffix)?
   String(state.detectedTitle).slice(0,-suffix.length).trim():state.detectedTitle;
 const prepared=prepareForJob(base,identity,{...state,detectedTitle:roleTitle,employer:state.employer});
 console.log('LINKEDIN CV PREPARATION:',JSON.stringify({ready:prepared.valid,reason:prepared.reason||null,diagnostic:prepared.diagnostic||null,pdf:prepared.pdf||null}));
 const cvResult={ready:prepared.valid,reason:prepared.reason||null,pdf:prepared.valid?path.basename(prepared.pdf):null};
 const result={status:'partial',jobId:identity.marker,title:state.detectedTitle,company:state.employer,
   cv:cvResult,steps:[],submitted:false};
 if(!prepared.valid)return {...result,status:'blocked',reason:'No audited job-specific CV'};
 state.resumePath=prepared.pdf;save();
 const expectedResumeSize=fs.statSync(prepared.pdf).size;
 const resumeProofValid=()=>{
  const proof=state.linkedinResumeUpload;
  return !!(proof && proof.verified===true && proof.jobId===identity.marker &&
    proof.pdf===prepared.pdf && proof.size===expectedResumeSize);
 };
 // If LinkedIn has restored the final review screen but this job-specific
 // PDF was not positively uploaded by this agent, do not proceed to submit.
 const startsOnFinalReview=/\bSubmit application\b/i.test(heading) &&
   !/select or upload a resume|upload resume/i.test(heading);
 if(startsOnFinalReview && !resumeProofValid()){
  if(!await humanHandoff(['The application is on its final review screen, but this run has no verified upload record for the tailored CV. Use Back in LinkedIn to return to the Resume step, upload/confirm the tailored CV, then press ENTER. Do NOT submit the application.']))
   return {...result,status:'blocked',reason:'Final review reached without verified tailored resume upload'};
  await pause(page);
  const returned=await modal(page);
  if(!returned.root)return {...result,status:'blocked',reason:'Could not verify application after returning to resume step'};
  const returnedText=await returned.root.innerText();
  if(/\\bSubmit application\\b/i.test(returnedText) && !/select or upload a resume|upload resume/i.test(returnedText))
   return {...result,status:'blocked',reason:'Still on final review without verified tailored resume upload'};
 }
 const profilePath=path.join(base,'profile.json');
 let profile={};
 if(fs.existsSync(profilePath)){try{profile=JSON.parse(fs.readFileSync(profilePath,'utf8')).personal||{};}catch{}}
 const person={
  'linkedin':profile.linkedin||'[REDACTED_LINKEDIN_URL]',
  'linkedin profile':profile.linkedin||'[REDACTED_LINKEDIN_URL]',
  'linkedin url':profile.linkedin||'[REDACTED_LINKEDIN_URL]',
  'linkedin profile url':profile.linkedin||'[REDACTED_LINKEDIN_URL]',
  'current location':profile.city||profile.location||'[REDACTED_CITY]',
  'how many years of product management experience do you have': '11',
  email:profile.email, 'email address':profile.email,
  'phone number':profile.phone, 'mobile phone number':profile.phone,'mobile phone':profile.phone,
  'first name':String(profile.fullName||'').split(' ')[0],
  'last name':String(profile.fullName||'').split(' ').slice(1).join(' ')
 };
 // Explicit candidate-confirmed compensation and availability facts.
 // Match only unambiguous field labels; units determine numeric representation.
 function verifiedScreeningValue(label,type){
  const l=norm(label);
  const numeric=type==='number'||/(\bnumber\b|\bdays\b|\blpa\b|\blakhs?\b|\binr\b|\bannual\b)/i.test(label);
  // Common employer shorthand in LinkedIn screening forms.
  // Only use confirmed facts for explicit short labels.
  if(/^(?:your\s+)?(?:notice|notice period)\??$/.test(l))
   return type==='number'?'0':'0';
  if(/^(?:your\s+)?ctc\??$/.test(l))
   return '5857000';
  if(/notice period|days? (?:of )?notice|how soon can you join|joining availability|availability to join/i.test(l)){
   if(/how soon can you join/i.test(l) && !numeric)return 'Immediate';
   return numeric?'0':'Immediate Joiner';
  }
  if(/\b(current|present|existing)\b/.test(l)&&/\b(ctc|compensation|salary|package|pay)\b/.test(l)){
   if(/\bfixed\b/.test(l)){
    if(/\b(inr|rupees)\b|₹/.test(label)&&!/lpa|lakh/i.test(l))return '[REDACTED_COMPENSATION]';
    return /lpa|lakh/i.test(l)?'55':null;
   }
   if(/\bvariable\b/.test(l)){
    if(/\b(inr|rupees)\b|₹/.test(label)&&!/lpa|lakh/i.test(l))return '[REDACTED_COMPENSATION]';
    return /lpa|lakh/i.test(l)?'2.57':null;
   }
   if(/\b(inr|rupees)\b|₹/.test(label)&&!/lpa|lakh/i.test(l))return '5857000';
   if(/lpa|lakh/.test(l))return '[REDACTED_COMPENSATION]';
   return '5857000';
  }
  // Expected compensation is location- and role-dependent; require candidate confirmation.\n  return null;
 }
 // Never auto-answer screening questions/EEO questions from an inferred value.
 let handoffs=0;
 for(let step=0;step<8;step++){
  const current=await modal(page);
  if(!current.root){result.reason='Modal closed unexpectedly';break;}
  const r=current.root,inputs=await fields(r),filled=[],unresolved=[];
  const mobileFields=inputs.filter(f=>/\bmobile\b/i.test(f.label));
  let phoneCodeReady=true;
  if(mobileFields.length&&profile.phone){
   const phoneCodeFields=inputs.filter(f=>f.type==='select-one'&&/phone country code/i.test(f.label));
   if(phoneCodeFields.length!==1){
    phoneCodeReady=false;
    unresolved.push('Could not uniquely verify the separate +91 phone country code.');
   }else{
    const codeField=phoneCodeFields[0];
    let codeState=await linkedinUI.readSelectState(r,codeField.i);
    const isIndia91=state=>!!state&&isIndiaPlus91Code(state.label)&&
     (state.value==='+91'||/^\+91\b/.test(state.label)||/^\+91\b/.test(state.value)||/\bindia\b/i.test(state.label));
    if(!isIndia91(codeState)&&(!codeState?.value||linkedinUI.placeholderOption(codeState.label))){
     const selected=await linkedinUI.selectUniqueOption(r,codeField.i,
      o=>isIndiaPlus91Code(o.text),{timeout:5000});
     if(selected.status==='selected')codeState=selected.state;
    }
    if(!isIndia91(codeState)){
     phoneCodeReady=false;
     unresolved.push('Separate phone country code is not verified as India +91.');
    }
   }
  }
  for(const f of inputs){
   if(f.type==='file'||f.type==='checkbox'||f.type==='radio'||f.type==='select-one')continue;
   const key=norm(f.label).replace(/\s*\*$/,'');
   const questionPolicy=classifyQuestion(f.label,f.required);
   if(questionPolicy.action==='human_required'){
    unresolved.push('Candidate must answer '+(f.label||'an unlabeled sensitive question'));
    continue;
   }
   let val=person[key] ?? verifiedScreeningValue(f.label,f.type);
   const isMobileField=/\bmobile\b/i.test(f.label);
   if(isMobileField&&person[key]){
    if(!phoneCodeReady){continue;}
    val=normalizeIndianMobilePhone(person[key]);
    if(!val){unresolved.push('Verified Indian mobile number is invalid or ambiguous; candidate review required.');continue;}
   }
   if(!val){if(f.required&&!f.value)unresolved.push(f.label||'Unlabelled required field');continue;}
   if(f.value){
    if(isMobileField){
     const prefill=assessIndianMobilePrefill(val,f.value);
     if(prefill==='keep')continue;
     if(prefill==='conflict'){unresolved.push('Conflicting '+f.label);continue;}
     // Same verified number is present in a country-prefixed/trunk format;
     // rewrite it to the ten national digits required by this field.
    }else{
    const digits=x=>String(x||'').replace(/\D/g,'');
    const phone=/phone|mobile/i.test(f.label);
    const equivalent=phone?(digits(f.value).length>=10&&digits(val).length>=10&&digits(f.value).slice(-10)===digits(val).slice(-10)):norm(f.value)===norm(val);
    if(!equivalent)unresolved.push('Conflicting '+f.label);
    continue;
    }
   }
   if(await linkedinUI.fieldLocator(r,f.i).count()!==1)continue;
   try{
    const fill=await linkedinUI.fillVerifiedTextField(page,r,f,val,{typingDelayMs:110,timeoutMs:16000,pauseMs:550});
    if(fill.status==='verified'&&(!isMobileField||verifyIndianMobileFillResult(val,fill)))filled.push(f.label);
    else unresolved.push(isMobileField?'Mobile number read-back did not match the verified national number.':'Not retained: '+f.label);
   }catch(e){unresolved.push(f.label+': '+String(e.message).split('\\n')[0].slice(0,70));}
  }
  let upload='not-verified';
  const text=await r.innerText();
  const resumeEvidence=await linkedinUI.resumeUploadStep(r);
  const resumeStep=resumeEvidence.active;
  if(resumeStep){
   if(resumeProofValid()){
    // Reuse the job-bound upload proof already persisted by an earlier step;
    // re-selecting the file here can disrupt LinkedIn's in-flight upload UI.
    upload='verified';
   }else{
    const proof=await linkedinUI.uploadResumeAndVerify(page,r,prepared.pdf,expectedResumeSize,
     {waitForCompletion:true,timeoutMs:15000,pollIntervalMs:500,stableForMs:1500});
    upload=proof.status==='verified'?'verified':proof.status==='failed'?'failed: '+proof.reason:proof.reason;
    if(proof.status==='verified'){
     state.linkedinResumeUpload={jobId:identity.marker,pdf:prepared.pdf,size:expectedResumeSize,
      verified:true,uploadedAt:new Date().toISOString()};save();
    }
   }
  }else upload='not-on-resume-step';
  // Native LinkedIn selects are often prepopulated, or use a placeholder
  // option with an empty value. Fill only the verified India defaults.
  const beforeSelections=await fields(r);
  for(const f of beforeSelections){
   if(f.type!=='select-one')continue;
   const current=await linkedinUI.readSelectState(r,f.i);
   if(!current)continue;
   const chosen=!!current.value&&!linkedinUI.placeholderOption(current.label);
   if(chosen)continue;
   const label=norm(f.label);
   const matches=/phone country code/.test(label)?
      o=>/india.*\+91|\+91.*india|^\+91$/.test(o.text.toLowerCase()):
      /^country\b/.test(label)?o=>/^india$/i.test(o.text):()=>false;
   const choice=await linkedinUI.selectUniqueOption(r,f.i,matches,{timeout:5000});
   if(choice.status==='selected'){
    await pause(page);
   }
  }
  const after=await fields(r);
  for(const f of after){
   if(['radio','checkbox','select-one'].includes(f.type)&&f.required){
    const selected=await linkedinUI.selectionSatisfied(r,f);
    if(!selected)unresolved.push('Selection requires review: '+(f.label||f.type));
    continue;
   }
   if(f.required&&!f.value&&!['file','checkbox','radio'].includes(f.type)&&!unresolved.includes(f.label))
    unresolved.push(f.label);
  }
  const navigation=await linkedinUI.intermediateAction(r),labels=navigation.labels;
  if(resumeStep && upload!=='verified')unresolved.push('Tailored resume upload not positively verified');
  if(!resumeStep && /\\bSubmit application\\b/i.test(text) && !resumeProofValid())
   unresolved.push('Final review blocked: tailored resume upload has no verified job-specific record');
  result.steps.push({step:step+1,filled,unresolved,upload,buttons:labels.map(x=>x.trim()).filter(Boolean).slice(-12)});
  state.applicationCheckpoint={jobId:identity.marker,step:step+1,stepSignature:await stepSignature(page),
   questionPolicyVersion:1,screeningPolicy:inputs.map(f=>({label:f.label,required:f.required,...classifyQuestion(f.label,f.required)})),resumePdf:prepared.pdf,
   resumePdfSize:expectedResumeSize,updatedAt:new Date().toISOString(),submitted:false};
  save();
  // Review opens LinkedIn's final confirmation page, but never submits.
  // Distinguish it from Review and Submit / Submit application.
  const safe=navigation.safe;
  if(unresolved.length){
   if(handoffs<3 && await humanHandoff(unresolved)){
    handoffs++;
    // Reinspect the same live modal after human changes; never navigate
    // blindly or reuse stale field state. Do not require a new process.
    result.steps.pop();
    step--;
    await pause(page);
    continue;
   }
   result.reason='Unresolved required fields';
   break;
  }
  if(safe.length!==1){result.reason='No unique intermediate Next/Continue/Review';break;}
  const action=safe[0].trim();
  const next=navigation.button;
  if(await next.count()!==1||!await next.isEnabled()){result.reason='Navigation button not uniquely enabled';break;}
  const beforeStep=await stepSignature(page);
  await pause(page);
  try{
   await next.click({timeout:7000});
   await page.waitForTimeout(850);
   const afterStep=await stepSignature(page);
   if(action==='Review' && afterStep!==beforeStep){
    result.status='review-needed';
    result.reason='Final LinkedIn review page reached; inspect and submit manually';
    break;
   }
   if(afterStep===beforeStep){
    console.log('LINKEDIN NAVIGATION DID NOT ADVANCE: step unchanged');
    if(handoffs<3 && await humanHandoff(['LinkedIn stayed on the same step. Fix any validation issues or click Next in Chrome, then press ENTER'])){
     handoffs++;
     const afterHuman=await stepSignature(page);
     if(afterHuman===beforeStep){result.reason='Step unchanged after manual handoff';break;}
     continue;
    }
    result.reason='Step unchanged after Next';
    break;
   }
  }catch(e){
   console.log('NAVIGATION CLICK BLOCKED:',String(e.message||e).split('\\n')[0]);
   if(handoffs<3 && await humanHandoff(['Click Next manually in Chrome, then return to Terminal'])){
    handoffs++;
    // Human may already have navigated to the next modal step.
    // Reinspect live state on the next iteration rather than clicking again.
    await pause(page);
    continue;
   }
   result.reason='Next could not be clicked; manual handoff declined or unavailable';
   break;
  }
 }
 result.reason ||= 'Maximum safe step count reached';
 // Only the explicitly verified final review page is a successful handoff.
 // Upload/field/navigation failures must remain blocked, never look ready.
 result.status=result.reason==='Final LinkedIn review page reached; inspect and submit manually'
  ? 'review-needed' : 'blocked';
 return result;
}
module.exports={run,normalizeIndianMobilePhone,verifyIndianMobileFillResult};
