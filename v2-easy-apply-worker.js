'use strict';
// LinkedIn Easy Apply: job-bound, resumable, no final Submit/consent.
const fs=require('node:fs'),path=require('node:path');
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const {classifyQuestion}=require('./v2-question-policy');
const pause=p=>p.waitForTimeout(550);
async function humanHandoff(unresolved){
 if(!process.stdin.isTTY)return false;
 const readline=require('node:readline/promises');
 const rl=readline.createInterface({input:process.stdin,output:process.stdout});
 try{
  console.log('\\nHUMAN HANDOFF — fill these fields in Chrome:',JSON.stringify(unresolved));
  const answer=await rl.question('After filling the fields, press ENTER to resume (type stop to quit): ');
  return !/^(stop|quit|exit)$/i.test(answer.trim());
 }finally{rl.close();}
}
async function scanModal(page){
 // A LinkedIn messaging overlay may be the only [role=dialog].
 // Prefer a unique application-root structure, including resumed steps
 // where "Apply to ..." no longer appears in the heading.
 const scan=await page.evaluate(()=>{
  const visible=e=>!!e.getClientRects().length &&
    getComputedStyle(e).visibility!=='hidden';
  const tidy=s=>String(s||'').replace(/\s+/g,' ').trim();
  const selector='dialog[open],[role="dialog"],.jobs-easy-apply-modal';
  const nodes=[...document.querySelectorAll(selector)].filter(visible);
  const evidence=nodes.map((el,i)=>{
   const text=tidy(el.innerText);
   const headings=[...el.querySelectorAll('h1,h2,h3,[role="heading"]')]
     .map(h=>tidy(h.innerText));
   const flow=[...el.querySelectorAll('button')].filter(visible)
     .map(b=>tidy(b.innerText||b.getAttribute('aria-label')))
     .filter(x=>/^(Next|Continue|Review|Submit application)$/i.test(x));
   const applicationClass=el.matches('.jobs-easy-apply-modal,.jobs-easy-apply-content') ||
     !!el.querySelector('.jobs-easy-apply-content,.jobs-easy-apply-modal');
   const pageProgress=/\b\d+\s*\/\s*\d+\s*pages?\b/i.test(text);
   const applyHeading=headings.some(h=>/^Apply to\s+\S/i.test(h));
   // The final review screen may have no progress counter or form fields.
   // A unique Apply-to heading plus the terminal action is strong evidence.
   const finalReview=applyHeading && flow.some(x=>/^Submit application$/i.test(x));
   const messaging=!!el.closest('.msg-overlay-container,.msg-convo-wrapper') ||
      /(?:^|\s)close your conversation with\b/i.test(text.slice(0,220));
   const hasFields=!!el.querySelector('input,select,textarea,[data-test-form-element],form');
   const loading=!!el.querySelector('[aria-busy="true"],[role="progressbar"],[class*="loading" i],[class*="spinner" i]') ||
      /\bloading\b|please wait/i.test(text);
   const score=messaging?0:(applicationClass?3:0)+(pageProgress?3:0)+(applyHeading?2:0)+
      ((hasFields||flow.length>0)?1:0)+(finalReview?3:0);
   return {i,score,applicationClass,pageProgress,applyHeading,finalReview,
     loading,messaging,flow,tag:el.tagName};
  });
  const eligible=evidence.filter(e=>e.score>=4 && !e.messaging);
  // Prefer smallest nested application dialog when multiple selectors match.
  const maximal=eligible.filter(a=>!eligible.some(b=>b.i!==a.i &&
    nodes[a.i].contains(nodes[b.i]) && !nodes[b.i].contains(nodes[a.i])));
  document.querySelectorAll('[data-jobagent-easy-apply-dialog]').forEach(e=>
    e.removeAttribute('data-jobagent-easy-apply-dialog'));
  if(maximal.length===1)nodes[maximal[0].i].setAttribute('data-jobagent-easy-apply-dialog','yes');
  return {matches:maximal.length,evidence:evidence.map(({i,score,applicationClass,pageProgress,applyHeading,finalReview,loading,messaging,flow})=>
    ({i,score,applicationClass,pageProgress,applyHeading,finalReview,loading,messaging,flow}))};
 });
 if(scan.matches===1)return {root:page.locator('[data-jobagent-easy-apply-dialog="yes"]')};
 return {reason:scan.matches?'Multiple verified application modals':'No verified Easy Apply modal (messaging dialogs ignored)',diagnostic:scan.evidence};
}
const MODAL_REINSPECT_ATTEMPTS=16;
const MODAL_REINSPECT_INTERVAL_MS=750;
async function modal(page){
 let found=await scanModal(page);
 if(found.root)return found;
 // LinkedIn may mount the dialog shell, heading, spinner, and form controls
 // in separate render passes. Reinspect the same live dialog for up to 12s;
 // never click Apply again while a loading/application shell is present.
 for(let attempt=0;attempt<MODAL_REINSPECT_ATTEMPTS;attempt++){
  const pending=(found.diagnostic||[]).some(x=>(x.applyHeading||x.loading)&&!x.messaging);
  if(!pending)break;
  await page.waitForTimeout(MODAL_REINSPECT_INTERVAL_MS);
  found=await scanModal(page);
  if(found.root)return found;
 }
 return found;
}
async function fields(root){
 return root.evaluate(el=>{
  const vis=e=>!!e.getClientRects().length;
  const tidy=s=>String(s||'').replace(/\s+/g,' ').trim();
  const inputs=[...el.querySelectorAll('input,select,textarea')].filter(vis).filter(e=>e.type!=='hidden');
  inputs.forEach((e,i)=>e.setAttribute('data-jobagent-linkedin-field',String(i)));
  return inputs.map((e,i)=>{
   const container=e.closest('.fb-dash-form-element,.artdeco-text-input--container,.jobs-easy-apply-form-section__group,.jobs-easy-apply-form-section__container,[data-test-form-element]')||e.parentElement;
   const nearbyLabel=container?.querySelector('label');
   const labelledBy=tidy((e.getAttribute('aria-labelledby')||'').split(/\s+/)
    .map(id=>el.ownerDocument.getElementById(id)?.innerText||'').filter(Boolean).join(' '));
   const labelText=tidy([...(e.labels||[])].map(x=>x.innerText).join(' '));
   const legend=tidy(e.closest('fieldset')?.querySelector('legend')?.innerText);
   const label=labelText||labelledBy||tidy(e.getAttribute('aria-label'))||
    tidy(nearbyLabel?.innerText)||legend||tidy(e.getAttribute('placeholder'));
   const required=e.required||e.getAttribute('aria-required')==='true'||
    container?.getAttribute('aria-required')==='true'||!!label.match(/\*/);
   const sectionRoot=container?.closest('.jobs-easy-apply-form-section__container,section,[role="group"]');
   const section=tidy(sectionRoot?.getAttribute('aria-label')||
    sectionRoot?.querySelector('h2,h3,h4,[role="heading"]')?.innerText);
   return {i,label,type:e.type||e.tagName.toLowerCase(),value:String(e.value||'').slice(0,90),
    required,section:section.slice(0,100)};
  });
 });
}
async function stepSignature(page){
 const m=await modal(page);
 if(!m.root)return null;
 return m.root.evaluate(el=>{
  const t=x=>String(x||'').replace(/\s+/g,' ').trim();
  const progress=t((el.innerText||'').match(/\b\d+\s*\/\s*\d+\s*pages?\b/i)?.[0]||'');
  const heading=[...el.querySelectorAll('h2,h3,h4,[role="heading"]')].map(e=>t(e.innerText)).filter(Boolean).slice(0,5);
  const fields=[...el.querySelectorAll('input,select,textarea')].filter(e=>e.getClientRects().length)
    .map(e=>(e.getAttribute('name')||e.getAttribute('id')||e.getAttribute('aria-label')||'')+':'+e.type);
  return JSON.stringify({progress,heading,fields});
 });
}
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
  for(const f of inputs){
   if(f.type==='file'||f.type==='checkbox'||f.type==='radio'||f.type==='select-one')continue;
   const key=norm(f.label).replace(/\s*\*$/,'');
   const questionPolicy=classifyQuestion(f.label,f.required);
   if(questionPolicy.action==='human_required'){
    unresolved.push('Candidate must answer '+(f.label||'an unlabeled sensitive question'));
    continue;
   }
   const val=person[key] ?? verifiedScreeningValue(f.label,f.type);
   if(!val){if(f.required&&!f.value)unresolved.push(f.label||'Unlabelled required field');continue;}
   if(f.value){
    const digits=x=>String(x||'').replace(/\D/g,'');
    const phone=/phone|mobile/i.test(f.label);
    const equivalent=phone?(digits(f.value).length>=10&&digits(val).length>=10&&digits(f.value).slice(-10)===digits(val).slice(-10)):norm(f.value)===norm(val);
    if(!equivalent)unresolved.push('Conflicting '+f.label);
    continue;
   }
   const loc=r.locator('[data-jobagent-linkedin-field="'+f.i+'"]');
   if(await loc.count()!==1)continue;
   try{
    await loc.click({timeout:4000});
    await loc.pressSequentially(String(val),{delay:110,timeout:16000});
    await pause(page);
    if(norm(await loc.inputValue())===norm(val))filled.push(f.label);
    else unresolved.push('Not retained: '+f.label);
   }catch(e){unresolved.push(f.label+': '+String(e.message).split('\\n')[0].slice(0,70));}
  }
  let upload='not-verified';
  const text=await r.innerText();
  const resumeStep=/select or upload a resume|upload resume/i.test(text);
  if(resumeStep){
   const filename=path.basename(prepared.pdf);
   const expectedSize=expectedResumeSize;
   let chosen=false,chosenInput=null;
   try{
    const inputs=r.locator('input[type="file"]');
    const uploadButtons=r.getByRole('button',{name:/^Upload resume$/i});
    if(await inputs.count()===1){
     chosenInput=await inputs.first().elementHandle();
     await inputs.setInputFiles(prepared.pdf,{timeout:7500});
     chosen=true;
    }else if(await uploadButtons.count()===1){
     // LinkedIn sometimes creates the file input outside the dialog.
     const button=uploadButtons.first();
     const pickerPromise=page.waitForEvent('filechooser',{timeout:6500}).catch(()=>null);
     await button.click({timeout:5500});
     const picker=await pickerPromise;
     if(picker){
      await picker.setFiles(prepared.pdf,{timeout:7500});
      chosenInput=await picker.element();
      chosen=true;
     }else upload='Upload resume did not open a file chooser';
    }else upload='Resume input/button not unique';
    if(chosen){
     await page.waitForTimeout(1500);
     const afterUpload=await r.innerText();
     const expected={name:filename,size:expectedSize};
     const domSelected=await page.locator('input[type="file"]').evaluateAll((els,want)=>
      els.some(e=>[...(e.files||[])].some(file=>file.name===want.name&&file.size===want.size)),expected).catch(()=>false);
     const handleSelected=chosenInput?await chosenInput.evaluate((e,want)=>
      [...(e.files||[])].some(file=>file.name===want.name&&file.size===want.size),expected).catch(()=>false):false;
     const fileUi=afterUpload.includes(filename);
     const exactFileSelected=domSelected||handleSelected;
     if(exactFileSelected && fileUi){
      upload='verified';
      state.linkedinResumeUpload={jobId:identity.marker,pdf:prepared.pdf,size:expectedSize,
       verified:true,uploadedAt:new Date().toISOString()};
      save();
     }else{
      upload=exactFileSelected?'file-selected-but-not-confirmed-in-LinkedIn-UI':
       fileUi?'filename-visible-but-file-selection-unverified':'upload-not-confirmed';
     }
    }
   }catch(e){
    upload='failed: '+String(e.message||e).split('\\n')[0].slice(0,150);
   }
  }else upload='not-on-resume-step';
  // Native LinkedIn selects are often prepopulated, or use a placeholder
  // option with an empty value. Fill only the verified India defaults.
  const beforeSelections=await fields(r);
  for(const f of beforeSelections){
   if(f.type!=='select-one')continue;
   const select=r.locator('[data-jobagent-linkedin-field="'+f.i+'"]');
   if(await select.count()!==1)continue;
   const current=await select.evaluate(e=>({
    value:e.value, label:e.options[e.selectedIndex]?.text?.trim()||'',
    options:[...e.options].map(o=>({value:o.value,text:o.text.trim()}))
   })).catch(()=>null);
   if(!current)continue;
   const chosen=!!current.value && !/^(select|choose|please select)(\s|$)/i.test(current.label);
   if(chosen)continue;
   const label=norm(f.label);
   const desired=/phone country code/.test(label)?
      current.options.filter(o=>/india.*\+91|\+91.*india|^\+91$/.test(o.text.toLowerCase())):
      /^country\b/.test(label)?current.options.filter(o=>/^india$/i.test(o.text)):[];
   if(desired.length===1 && desired[0].value){
    await select.selectOption(desired[0].value,{timeout:5000});
    await pause(page);
   }
  }
  const after=await fields(r);
  for(const f of after){
   if(['radio','checkbox','select-one'].includes(f.type)&&f.required){
    const currentField=r.locator('[data-jobagent-linkedin-field="'+f.i+'"]');
    let selected=false;
    if(await currentField.count()===1){
     selected=await currentField.evaluate(e=>e.tagName==='SELECT'?
       e.selectedIndex>=0&&!!e.value&& !/^(select|choose|please select)(\s|$)/i.test(e.options[e.selectedIndex]?.text||''):
       e.checked).catch(()=>false);
    }
    if(!selected)unresolved.push('Selection requires review: '+(f.label||f.type));
    continue;
   }
   if(f.required&&!f.value&&!['file','checkbox','radio'].includes(f.type)&&!unresolved.includes(f.label))
    unresolved.push(f.label);
  }
  const labels=await r.locator('button:visible').allTextContents();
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
  const safe=labels.filter(x=>/^(Next|Continue|Review)$/i.test(x.trim()));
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
  const next=r.getByRole('button',{name:/^(Next|Continue|Review)$/i});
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
module.exports={run};
