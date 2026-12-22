'use strict';

// Shared, low-level LinkedIn DOM and Playwright interactions. This module does
// not decide which facts may be entered or when a workflow may advance.
function inspectLinkedInModalDocument(document,options={}){
 const {markRoot=false,verification='inspector',includeValues=false,includeSections=true}=options;
 // Match V1's established visibility test so sharing this code does not alter
 // which LinkedIn controls its worker treats as visible.
 const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
 const tidy=s=>String(s||'').replace(/\s+/g,' ').trim();
 const redact=s=>tidy(s).replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'[REDACTED EMAIL]')
  .replace(/(?<![\w/])\+?\d[\d\s().-]{6,}\d(?![\w/])/g,'[REDACTED PHONE]');
 const clip=(s,n)=>redact(s).slice(0,n);
 const className=el=>typeof el.className==='string'?el.className:(el.getAttribute('class')||'');
 const aria=el=>Object.fromEntries([...el.attributes].filter(a=>a.name.startsWith('aria-')).map(a=>[a.name,redact(a.value)]));
 const summarize=el=>({tag:el.tagName.toLowerCase(),className:className(el),role:el.getAttribute('role'),aria:aria(el),text:clip(el.innerText,180)});
 const selector='dialog[open],[role="dialog"],.jobs-easy-apply-modal';
 const nodes=[...document.querySelectorAll(selector)].filter(visible);
 const evidence=nodes.map((el,i)=>{
  const text=tidy(el.innerText);
  const headings=[...el.querySelectorAll('h1,h2,h3,[role="heading"]')].map(h=>tidy(h.innerText));
  const flow=[...el.querySelectorAll('button')].filter(visible).map(b=>tidy(b.innerText||b.getAttribute('aria-label')))
   .filter(x=>/^(Next|Continue|Review|Submit application)$/i.test(x));
  const applicationClass=el.matches('.jobs-easy-apply-modal,.jobs-easy-apply-content')||!!el.querySelector('.jobs-easy-apply-content,.jobs-easy-apply-modal');
  // Keep worker verification identical to V1's established slash counter.
  // The read-only inspector separately accepts LinkedIn's "Page N of M" UI.
  const pageProgress=/\b\d+\s*\/\s*\d+\s*pages?\b/i.test(text);
  const applyHeading=headings.some(h=>/^Apply to\s+\S/i.test(h));
  const finalReview=applyHeading&&flow.some(x=>/^Submit application$/i.test(x));
  const messaging=!!el.closest('.msg-overlay-container,.msg-convo-wrapper')||/(?:^|\s)close your conversation with\b/i.test(text.slice(0,220));
  const hasFields=!!el.querySelector('input,select,textarea,[data-test-form-element],form');
  const loading=!!el.querySelector('[aria-busy="true"],[role="progressbar"],[class*="loading" i],[class*="spinner" i]')||/\bloading\b|please wait/i.test(text);
  const score=messaging?0:(applicationClass?3:0)+(pageProgress?3:0)+(applyHeading?2:0)+((hasFields||flow.length>0)?1:0)+(finalReview?3:0);
  return {i,score,applicationClass,pageProgress,applyHeading,finalReview,loading,messaging,flow,tag:el.tagName.toLowerCase(),headings};
 });
 const workerEligible=evidence.filter(e=>e.score>=4&&!e.messaging);
 const workerMatches=workerEligible.filter(a=>!workerEligible.some(b=>b.i!==a.i&&nodes[a.i].contains(nodes[b.i])&&!nodes[b.i].contains(nodes[a.i])));
 const inspectEligible=evidence.filter(e=>{
  const el=nodes[e.i],heading=e.headings.some(h=>/^apply\s+to\b/i.test(h));
  const controls=[...el.querySelectorAll('input,select,textarea')].filter(x=>visible(x)&&x.type!=='hidden');
  const inspectProgress=/\b(?:page\s*)?\d+\s*(?:\/|of)\s*\d+\s*(?:pages?)?\b/i.test(el.innerText||'');
  return !e.messaging&&(heading||el.matches('.jobs-easy-apply-modal'))&&
   (controls.length>0||inspectProgress||/contact info|resume|screening questions/i.test(el.innerText||''));
 });
 const candidates=verification==='inspector'?inspectEligible:workerMatches;
 const matches=candidates.length;
 if(markRoot){
  document.querySelectorAll('[data-jobagent-easy-apply-dialog]').forEach(el=>el.removeAttribute('data-jobagent-easy-apply-dialog'));
  if(matches===1)nodes[candidates[0].i].setAttribute('data-jobagent-easy-apply-dialog','yes');
 }
 const diagnostics=nodes.map((dialog,index)=>{
  const controls=[...dialog.querySelectorAll('input,select,textarea')].filter(visible);
  const children=[...new Set([...dialog.children,...dialog.querySelectorAll('[role],[aria-label],[aria-labelledby],[aria-describedby],[aria-busy],[class*="easy-apply"],form,section,main')])]
   .filter(el=>el!==dialog&&visible(el)).slice(0,30).map(summarize);
  const loadingNodes=[...dialog.querySelectorAll('[aria-busy="true"],[role="progressbar"],[class*="loading" i],[class*="spinner" i]')].filter(visible);
  const containers=[...dialog.querySelectorAll('form,[class*="easy-apply"],[data-test-modal],[role="main"],main,section')]
   .filter(el=>visible(el)&&(el.querySelector('input,select,textarea')||el.matches('form,[class*="easy-apply"],[data-test-modal]')))
   .slice(0,15).map(el=>({...summarize(el),visibleControlCounts:{inputs:[...el.querySelectorAll('input')].filter(visible).length,
    selects:[...el.querySelectorAll('select')].filter(visible).length,textareas:[...el.querySelectorAll('textarea')].filter(visible).length}}));
  const evidenceItem=evidence[index];
  return {className:className(dialog),role:dialog.getAttribute('role'),tag:dialog.tagName.toLowerCase(),
   heading:clip(dialog.querySelector('h1,h2,h3,[role="heading"]')?.innerText||dialog.getAttribute('aria-label'),200),
   visibleText:clip(dialog.innerText,1000),
   visibleControlCounts:{inputs:controls.filter(x=>x.tagName==='INPUT'&&x.type!=='hidden').length,
    selects:controls.filter(x=>x.tagName==='SELECT').length,textareas:controls.filter(x=>x.tagName==='TEXTAREA').length},
   visibleButtonLabels:[...dialog.querySelectorAll('button')].filter(visible).map(b=>clip(b.getAttribute('aria-label')||b.innerText,100)).filter(Boolean),
   relevantChildren:children,loadingState:{detected:loadingNodes.length>0||/\bloading\b|please wait/i.test(dialog.innerText||''),nodes:loadingNodes.slice(0,10).map(summarize)},
   nestedApplicationContainer:{detected:containers.length>0,candidates:containers},
   evidence:evidenceItem};
 });
 const titles=nodes.map((el,i)=>evidence[i].headings[0]||clip(el.innerText,120));
 if(matches!==1)return {verified:false,dialogs:nodes.length,matches,titles,diagnostics,evidence:evidence.map(({i,score,applicationClass,pageProgress,applyHeading,finalReview,loading,messaging,flow})=>
  ({i,score,applicationClass,pageProgress,applyHeading,finalReview,loading,messaging,flow}))};
 const root=nodes[candidates[0].i];
 const fieldElements=[...root.querySelectorAll('input,select,textarea')].filter(visible).filter(el=>el.type!=='hidden');
 const fields=fieldElements.map((el,index)=>{
  const container=el.closest('.fb-dash-form-element,.artdeco-text-input--container,.jobs-easy-apply-form-section__group,.jobs-easy-apply-form-section__container,[data-test-form-element]')||el.parentElement;
  const nearbyLabel=container?.querySelector('label');
  const labelledBy=tidy((el.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.innerText||'').filter(Boolean).join(' '));
  const labelValues=[...(el.labels||[])].map(label=>tidy(label.innerText)).filter(Boolean);
  const labelText=verification==='v1'?(labelValues[0]||''):labelValues.join(' ');
  const legend=tidy(el.closest('fieldset')?.querySelector('legend')?.innerText);
  const v1Label=labelText||el.getAttribute('aria-label')||el.closest('.fb-dash-form-element')?.querySelector('label')?.innerText||'';
  const label=verification==='v1'?tidy(v1Label):labelText||labelledBy||tidy(el.getAttribute('aria-label'))||tidy(nearbyLabel?.innerText)||legend||tidy(el.getAttribute('placeholder'));
  const required=verification==='v1'?(el.required||el.getAttribute('aria-required')==='true'):
   (el.required||el.getAttribute('aria-required')==='true'||container?.getAttribute('aria-required')==='true'||!!label.match(/\*/));
  const sectionRoot=container?.closest('.jobs-easy-apply-form-section__container,section,[role="group"]');
  const field={i:index,label:label.replace(/\s+/g,' ').trim().slice(0,120),type:el.type||el.tagName.toLowerCase(),required};
  if(includeValues)field.value=String(el.value||'').slice(0,90);
  else field.hasValue=String(el.value||'').length>0;
  if(includeSections&&verification!=='v1')field.section=tidy(sectionRoot?.getAttribute('aria-label')||sectionRoot?.querySelector('h2,h3,h4,[role="heading"]')?.innerText).slice(0,100);
  return field;
 });
 const rootText=tidy(root.innerText);
 const progress=rootText.match(/\b(?:page\s*)?(\d+)\s*(?:\/|of)\s*(\d+)\s*(?:pages?)?\b/i);
 const heading=tidy(root.querySelector('h1,h2,h3,[role="heading"]')?.innerText);
 const buttons=[...root.querySelectorAll('button')].filter(visible).map(b=>tidy(b.getAttribute('aria-label')||b.innerText)).filter(Boolean);
 return {verified:true,dialogs:nodes.length,matches,heading,fields,buttons,
  progress:progress?`${progress[1]} of ${progress[2]}`:null,evidence:evidence.map(({i,score,applicationClass,pageProgress,applyHeading,finalReview,loading,messaging,flow})=>
   ({i,score,applicationClass,pageProgress,applyHeading,finalReview,loading,messaging,flow}))};
}

async function scanModal(page,{verification='worker'}={}){
 const source=inspectLinkedInModalDocument.toString();
 const scan=await page.evaluate(({source,verification})=>eval(`(${source})(document,{markRoot:true,verification})`),{source,verification});
 if(scan.verified)return {root:page.locator('[data-jobagent-easy-apply-dialog="yes"]'),scan};
 return {reason:scan.matches?'Multiple verified application modals':'No verified Easy Apply modal (messaging dialogs ignored)',diagnostic:scan.evidence||[],scan};
}

async function modal(page,{attempts=4,intervalMs=650,pending=e=>e.applyHeading&&!e.messaging,verification='worker'}={}){
 let found=await scanModal(page,{verification});if(found.root)return found;
 for(let attempt=0;attempt<attempts;attempt++){
  if(!(found.diagnostic||[]).some(pending))break;
  await page.waitForTimeout(intervalMs);found=await scanModal(page,{verification});if(found.root)return found;
 }
 return found;
}

function fieldsFromElement(el,options={}){
 const {verification='v1',includeValues=true,includeSections=false,mark=true}=options;
 const tidy=s=>String(s||'').replace(/\s+/g,' ').trim();
 const inputs=[...el.querySelectorAll('input,select,textarea')].filter(e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden').filter(e=>e.type!=='hidden');
 inputs.forEach((e,i)=>{if(mark)e.setAttribute('data-jobagent-linkedin-field',String(i));});
 return inputs.map((e,i)=>{
  const container=e.closest('.fb-dash-form-element,.artdeco-text-input--container,.jobs-easy-apply-form-section__group,.jobs-easy-apply-form-section__container,[data-test-form-element]')||e.parentElement;
  const nearbyLabel=container?.querySelector('label');
  const labelledBy=tidy((e.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>el.ownerDocument.getElementById(id)?.innerText||'').filter(Boolean).join(' '));
  const labelValues=[...(e.labels||[])].map(x=>tidy(x.innerText)).filter(Boolean);
  const labelText=verification==='v1'?(labelValues[0]||''):labelValues.join(' ');
  const legend=tidy(e.closest('fieldset')?.querySelector('legend')?.innerText);
  const oldLabel=labelText||e.getAttribute('aria-label')||e.closest('.fb-dash-form-element')?.querySelector('label')?.innerText||'';
  const label=verification==='v1'?tidy(oldLabel):labelText||labelledBy||tidy(e.getAttribute('aria-label'))||tidy(nearbyLabel?.innerText)||legend||tidy(e.getAttribute('placeholder'));
  const required=verification==='v1'?(e.required||e.getAttribute('aria-required')==='true'):
   (e.required||e.getAttribute('aria-required')==='true'||container?.getAttribute('aria-required')==='true'||!!label.match(/\*/));
  const field={i,label:label.replace(/\s+/g,' ').trim(),type:e.type||e.tagName.toLowerCase(),required};
  if(includeValues)field.value=String(e.value||'').slice(0,90);else field.hasValue=String(e.value||'').length>0;
  if(includeSections){const sectionRoot=container?.closest('.jobs-easy-apply-form-section__container,section,[role="group"]');field.section=tidy(sectionRoot?.getAttribute('aria-label')||sectionRoot?.querySelector('h2,h3,h4,[role="heading"]')?.innerText).slice(0,100);}
  return field;
 });
}

async function fields(root,options={}){
 return root.evaluate((el,{source,options})=>eval(`(${source})(el,options)`),{source:fieldsFromElement.toString(),options});
}
function fieldLocator(root,index){return root.locator('[data-jobagent-linkedin-field="'+String(index)+'"]');}
async function stepSignature(page,modalOptions={}){
 const found=await modal(page,modalOptions);if(!found.root)return null;
 return found.root.evaluate(el=>{
  const t=x=>String(x||'').replace(/\s+/g,' ').trim();
  const progress=t((el.innerText||'').match(/\b\d+\s*\/\s*\d+\s*pages?\b/i)?.[0]||'');
  const heading=[...el.querySelectorAll('h2,h3,h4,[role="heading"]')].map(e=>t(e.innerText)).filter(Boolean).slice(0,5);
  const controls=[...el.querySelectorAll('input,select,textarea')].filter(e=>e.getClientRects().length).map(e=>(e.getAttribute('name')||e.getAttribute('id')||e.getAttribute('aria-label')||'')+':'+e.type);
  return JSON.stringify({progress,heading,fields:controls});
 });
}
async function humanHandoff(unresolved){
 if(!process.stdin.isTTY)return false;
 const readline=require('node:readline/promises');const rl=readline.createInterface({input:process.stdin,output:process.stdout});
 try{console.log('\\nHUMAN HANDOFF — fill these fields in Chrome:',JSON.stringify(unresolved));
  const answer=await rl.question('After filling the fields, press ENTER to resume (type stop to quit): ');
  return !/^(stop|quit|exit)$/i.test(answer.trim());}finally{rl.close();}
}
async function readSelectState(root,index){
 const locator=fieldLocator(root,index);if(await locator.count()!==1)return null;
 return locator.evaluate(e=>e.tagName==='SELECT'?{value:e.value,label:e.options[e.selectedIndex]?.text?.trim()||'',
  options:[...e.options].map(o=>({value:o.value,text:o.text.trim()}))}:null);
}
function placeholderOption(label){return /^(select|choose|please select)(\s|$)/i.test(String(label||''));}
async function selectUniqueOption(root,index,candidates,{timeout=5000}={}){
 const locator=fieldLocator(root,index);if(await locator.count()!==1)return {status:'not-unique'};
 const current=await readSelectState(root,index);if(!current)return {status:'not-a-native-select'};
 if(current.value&&!placeholderOption(current.label))return {status:'already-selected',state:current};
 const matches=current.options.filter(candidates);
 if(matches.length!==1||!matches[0].value)return {status:'option-not-unique',matches:matches.length,state:current};
 await locator.selectOption(matches[0].value,{timeout});
 const after=await readSelectState(root,index);
 return after?.value===matches[0].value?{status:'selected',state:after}:{status:'selection-unverified',state:after};
}
async function selectionSatisfied(root,field){
 const locator=fieldLocator(root,field.i);if(await locator.count()!==1)return false;
 return locator.evaluate(e=>e.tagName==='SELECT'?e.selectedIndex>=0&&!!e.value&&
  !/^(select|choose|please select)(\s|$)/i.test(e.options[e.selectedIndex]?.text||''):!!e.checked).catch(()=>false);
}
async function resumeUploadStep(root){
 const text=await root.innerText().catch(()=>''),prompt=/select or upload a resume|upload\s+(?:your\s+)?resume/i.test(text);
 const fileInputs=await root.locator('input[type="file"]').count().catch(()=>0);
 const uploadButtons=await root.getByRole('button',{name:/^(?:Upload|Select) resume$/i}).count().catch(()=>0);
 return {active:prompt&&(fileInputs>0||uploadButtons>0),prompt,fileInputs,uploadButtons};
}
async function fillVerifiedTextField(page,root,field,value,{typingDelayMs=110,timeoutMs=16000,pauseMs=550}={}){
 const locator=fieldLocator(root,field.i);if(await locator.count()!==1)return {status:'not-unique'};
 await locator.click({timeout:4000});await locator.pressSequentially(String(value),{delay:typingDelayMs,timeout:timeoutMs});
 if(pauseMs)await page.waitForTimeout(pauseMs);
 const actual=await locator.inputValue();
 const normalize=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 return normalize(actual)===normalize(value)?{status:'verified',value:actual}:{status:'not-retained',value:actual};
}
async function uploadResumeAndVerify(page,root,pdf,expectedSize,options={}){
 const path=require('node:path'),filename=path.basename(pdf);let chosen=false,chosenInput=null;
 try{
  const inputs=root.locator('input[type="file"]'),uploadButtons=root.getByRole('button',{name:/^Upload resume$/i});
  if(await inputs.count()===1){chosenInput=await inputs.first().elementHandle();await inputs.setInputFiles(pdf,{timeout:7500});chosen=true;}
  else if(await uploadButtons.count()===1){const button=uploadButtons.first();const chooserPromise=page.waitForEvent('filechooser',{timeout:6500}).catch(()=>null);
   await button.click({timeout:5500});const chooser=await chooserPromise;
   if(chooser){await chooser.setFiles(pdf,{timeout:7500});chosenInput=await chooser.element();chosen=true;}
   else return {status:'unverified',reason:'Upload resume did not open a file chooser'};
  }else return {status:'unverified',reason:'Resume input/button not unique'};
  if(!chosen)return {status:'unverified',reason:'Resume selection did not occur'};
  const expected={name:filename,size:expectedSize};
  if(options.waitForCompletion){
   const timeoutMs=Math.max(1000,Number(options.timeoutMs)||15000);
   const pollIntervalMs=Math.max(100,Number(options.pollIntervalMs)||500);
   const stableForMs=Math.max(250,Number(options.stableForMs)||1500);
   const deadline=Date.now()+timeoutMs;let stableSince=null,lastSnapshot=null;
   while(Date.now()<=deadline){
    const snapshot=await root.evaluate((el,want)=>{
     const text=String(el.innerText||'').replace(/\s+/g,' ').trim();
     const inputs=[...el.querySelectorAll('input[type="file"]')];
     const selected=inputs.some(input=>[...(input.files||[])].some(file=>file.name===want.name&&file.size===want.size));
     const input=inputs.find(item=>item.files?.length);
     const uploadContainer=input?.closest('[class*="upload"],[data-test*="upload"],[data-test*="resume"]')||
      input?.parentElement?.parentElement||el;
     const busy=!!uploadContainer?.querySelector('[role="progressbar"],progress,[aria-busy="true"]')||
      /\b(uploading|processing upload|scanning file)\b/i.test(uploadContainer?.innerText||'');
     const failed=/\b(upload failed|failed to upload|could(?:n.t| not) upload|file type.{0,20}not supported|file is too large)\b/i.test(text);
     return {selected,fileVisible:text.includes(want.name),busy,failed};
    },expected).catch(()=>({selected:false,fileVisible:false,busy:true,failed:false}));
    lastSnapshot=snapshot;
    if(snapshot.failed)return {status:'failed',reason:'LinkedIn reported a resume upload error'};
    if(snapshot.selected&&snapshot.fileVisible&&!snapshot.busy){
     if(stableSince===null)stableSince=Date.now();
     if(Date.now()-stableSince>=stableForMs)return {status:'verified',filename,size:expectedSize};
    }else stableSince=null;
    await page.waitForTimeout(pollIntervalMs);
   }
   return {status:'unverified',reason:lastSnapshot?.busy?'resume upload remained in progress':'resume upload confirmation did not stabilize'};
  }
  await page.waitForTimeout(1500);const afterText=await root.innerText();
  const domSelected=await page.locator('input[type="file"]').evaluateAll((els,want)=>els.some(e=>[...(e.files||[])].some(f=>f.name===want.name&&f.size===want.size)),expected).catch(()=>false);
  const handleSelected=chosenInput?await chosenInput.evaluate((e,want)=>[...(e.files||[])].some(f=>f.name===want.name&&f.size===want.size),expected).catch(()=>false):false;
  const fileVisible=afterText.includes(filename),selected=domSelected||handleSelected;
  return selected&&fileVisible?{status:'verified',filename,size:expectedSize}:
   {status:'unverified',reason:selected?'file-selected-but-not-confirmed-in-LinkedIn-UI':fileVisible?'filename-visible-but-file-selection-unverified':'upload-not-confirmed'};
 }catch(error){return {status:'failed',reason:String(error.message||error).split('\n')[0].slice(0,150)};}
}
async function intermediateAction(root){
 const labels=(await root.locator('button:visible').allTextContents()).map(x=>x.trim()).filter(Boolean);
 const safe=labels.filter(x=>/^(Next|Continue|Review)$/i.test(x));
 const button=root.getByRole('button',{name:/^(Next|Continue|Review)$/i});
 return {labels,safe,button};
}

module.exports={inspectLinkedInModalDocument,scanModal,modal,fields,fieldsFromElement,fieldLocator,stepSignature,
 humanHandoff,readSelectState,placeholderOption,selectUniqueOption,selectionSatisfied,fillVerifiedTextField,
 resumeUploadStep,uploadResumeAndVerify,intermediateAction};
