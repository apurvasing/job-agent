'use strict';
// One safe Workday stage transition. No model calls, file uploads,
// account creation, or final submission. Explicit human answer required
// for past Alphabet employment; never infer it from a CV.
const readline=require('node:readline');
const {fillDiscoveredRequired,locate,phoneTypeArg,phoneTypeMatches}=require('./workday-fields');

const normalize=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
function fail(message){throw new Error(message);}
function alphabetQuestion(q){
  return /^have you ever worked with alphabet as temp\/vendor\/contractor,?\s*or as a full.time employee\??\s*\*?$/i.test(String(q||'').trim());
}
function explicitHistory(argv){
  const opts=argv.filter(x=>x.startsWith('--alphabet-history='));
  if(opts.length>1)fail('Provide --alphabet-history at most once.');
  if(!opts.length)return null;
  const value=opts[0].split('=').slice(1).join('=').trim().toLowerCase();
  if(value!=='yes'&&value!=='no')fail('Alphabet employment answer must be yes or no.');
  return value;
}
async function askHistory(argv){
  const given=explicitHistory(argv);
  if(given)return given;
  if(!process.stdin.isTTY)
    fail('Alphabet employment answer is needed. Run with --alphabet-history=yes or --alphabet-history=no, based on your actual history.');
  const reader=readline.createInterface({input:process.stdin,output:process.stdout});
  try{
    const value=await new Promise(resolve=>reader.question(
      'Have you ever worked with Alphabet/Google as an employee, contractor, temporary worker or vendor? [yes/no]: ',resolve));
    const answer=String(value||'').trim().toLowerCase();
    if(answer!=='yes'&&answer!=='no')fail('Answer must be yes or no. No form changes.');
    return answer;
  }finally{reader.close();}
}

async function markRadio(page){
  return page.evaluate(()=>{
    const visible=e=>!!e.getClientRects().length;
    const norm=v=>String(v||'').toLowerCase().replace(/\s+/g,' ').trim();
    const groups=[];
    for(const input of document.querySelectorAll('input[type="radio"]')){
      if(!visible(input))continue;
      let box=input.closest('fieldset,[role="radiogroup"]');
      if(!box){
        let p=input.parentElement;
        for(let i=0;i<8&&p;i++,p=p.parentElement){
          const found=[...p.querySelectorAll('input[type="radio"]')].filter(visible);
          if(found.length===2&&(p.innerText||'').length<650){box=p;break;}
        }
      }
      if(!box||groups.includes(box))continue;
      groups.push(box);
    }
    const matches=groups.filter(g=>/have you ever worked with alphabet as temp\/vendor\/contractor/i.test(norm(g.innerText)));
    if(matches.length!==1)return {ready:false,reason:'Question group not uniquely recognized',count:matches.length};
    const group=matches[0];
    const choices=[...group.querySelectorAll('input[type="radio"]')].filter(visible);
    if(choices.length!==2)return {ready:false,reason:'Expected exactly two question choices'};
    const match=choices.map(e=>{
      const fromLabel=[...(e.labels||[])].map(l=>l.innerText.trim()).filter(Boolean);
      const nearest=e.closest('label');
      return {e,label:(fromLabel.length===1?fromLabel[0]:
        (e.getAttribute('aria-label')||nearest?.innerText||'')).trim().toLowerCase()};
    });
    if(match.filter(x=>x.label==='yes').length!==1||
       match.filter(x=>x.label==='no').length!==1)
      return {ready:false,reason:'Yes/No options not uniquely labelled'};
    for(const item of match)item.e.setAttribute('data-jobagent-alphabet-choice',item.label);
    return {ready:true,answered:choices.some(e=>e.checked)};
  });
}
async function handleAlphabet(page,before,argv){
  const qs=before.radioGroups||[];
  if(qs.length!==1||!alphabetQuestion(qs[0].question))
    fail('Cannot safely identify the only Alphabet employment question. No answer guessed.');
  if(qs[0].answered){
    console.log('ALPHABET EMPLOYMENT: existing answer preserved.');
    return;
  }
  const mapped=await markRadio(page);
  if(!mapped.ready)fail('Cannot safely target Yes/No control: '+mapped.reason);
  const answer=await askHistory(argv);
  // Reverify the same active question and job state after human input.
  const fresh=await markRadio(page);
  if(!fresh.ready)fail('Question changed while waiting for the user. No changes.');
  const radio=page.locator('input[data-jobagent-alphabet-choice="'+answer+'"]');
  if(await radio.count()!==1)fail('Alphabet answer radio not unique.');
  await radio.check({timeout:4500});
  if(!await radio.isChecked())fail('Alphabet answer was not confirmed as selected.');
  console.log('ALPHABET EMPLOYMENT: explicit answer selected and verified ('+
    answer.toUpperCase()+').');
}

// Resolve the Country Phone Code widget using its OWN label. Never treat
// the unrelated "India" ADDRESS COUNTRY button as a phone-code selection.
async function phoneWidget(page){
  return page.evaluate(()=>{
    const visible=e=>!!e.getClientRects().length &&
      getComputedStyle(e).visibility!=='hidden';
    const n=t=>String(t||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
    const isPhoneLabel=t=>/^country phone code\s*\*?$/i.test(n(t));
    const inputs=[...document.querySelectorAll('input')].filter(visible);
    const label=e=>{
      const labels=[...(e.labels||[])].map(x=>n(x.innerText)).filter(Boolean);
      if(labels.length===1)return labels[0];
      const aria=e.getAttribute('aria-label')||'';
      if(aria)return n(aria);
      let p=e.parentElement;
      for(let depth=0;depth<4&&p;depth++,p=p.parentElement){
        const labs=[...p.querySelectorAll('label')].filter(visible);
        if(labs.length===1&&p.querySelectorAll('input,select,textarea').length===1)
          return n(labs[0].innerText);
      }
      return '';
    };
    const matches=inputs.filter(e=>isPhoneLabel(label(e)));
    if(matches.length!==1)
      return {ready:false,reason:'Country Phone Code search input is not unique',count:matches.length};
    const input=matches[0];
    input.setAttribute('data-jobagent-phone-search','1');
    // Search outward only until the FIRST smallest field container with
    // the associated Country Phone Code label AND a single dropdown button.
    let root=null,trigger=null;
    for(let p=input.parentElement,depth=0;depth<9&&p;depth++,p=p.parentElement){
      const fieldLabels=[...p.querySelectorAll('label,[data-automation-id="formFieldLabel"]')]
        .filter(visible).filter(l=>isPhoneLabel(l.innerText));
      if(!fieldLabels.length &&
         !isPhoneLabel(p.getAttribute('aria-label')||''))continue;
      const allButtons=[...p.querySelectorAll('button,[role="button"]')].filter(visible);
      const dropdowns=allButtons.filter(b=>
        /^(select one|india\s*\(\s*\+?91\s*\)|\+?\s*91)$/i.test(
          n(b.innerText||b.getAttribute('aria-label')||'')) ||
        /phone.*code/i.test(b.getAttribute('aria-label')||''));
      // Parent container spanning the full form is NOT acceptable.
      if(dropdowns.length!==1)continue;
      const otherFields=[...p.querySelectorAll('input')].filter(visible)
        .filter(e=>e!==input && /^(first|last|phone number|address|postal code)/i.test(label(e)));
      if(otherFields.length)continue;
      root=p;trigger=dropdowns[0];break;
    }
    if(!root || !trigger){
      return {ready:false,reason:'Phone-code field and its dropdown could not be isolated',
        inputFound:true,searchPlaceholder:input.getAttribute('placeholder')||'',
        nearbyButtons:[...document.querySelectorAll('button,[role="button"]')]
          .filter(visible).map(b=>n(b.innerText||b.getAttribute('aria-label')||''))
          .filter(t=>/^(select one|india|\+?91)$/i.test(t)).slice(0,8)};
    }
    root.setAttribute('data-jobagent-phone-group','1');
    trigger.setAttribute('data-jobagent-phone-trigger','1');
    const selection=n(trigger.innerText||trigger.getAttribute('aria-label')||'');
    const missing=/^select one$/i.test(selection)||!selection;
    const selected=/\b(?:india)\b/i.test(selection)&&/\+?\s*91\b/.test(selection) ||
      /^\+?\s*91\b/.test(selection);
    const errors=[...root.querySelectorAll('[role="alert"],[aria-invalid="true"],[data-automation-id*="error"],[id*="error"]')]
      .filter(visible).map(e=>n(e.innerText)).filter(Boolean).slice(0,5);
    return {ready:true,selection:selection.slice(0,90),missing,selected,
      disabled:!!input.disabled,readonly:!!input.readOnly,
      inputPlaceholder:input.getAttribute('placeholder')||'',errors};
  });
}
async function markPhone(page){return phoneWidget(page);}
async function findIndiaOption(page){
  return page.evaluate(()=>{
    const visible=e=>!!e.getClientRects().length &&
      getComputedStyle(e).visibility!=='hidden'&&
      getComputedStyle(e).display!=='none';
    const norm=t=>String(t||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
    const qualifies=t=>/\bindia\b/i.test(t)&&/(?:\+\s*91\b|\(\s*91\s*\)|\b91\s*[-–]\s*india\b)/i.test(t)
      && t.length<=95;
    const raw=[...document.querySelectorAll('[role="option"],li,button,[data-automation-id*="promptOption"],div,span')].
      filter(visible).filter(e=>qualifies(norm(e.innerText||'')));
    // Select the innermost element containing both the country and +91.
    const leaves=raw.filter(e=>!raw.some(other=>other!==e&&e.contains(other)));
    const targets=[];
    for(const leaf of leaves){
      let candidate=leaf.closest('[role="option"],[data-automation-id*="promptOption"],li')||leaf;
      if(!visible(candidate)||norm(candidate.innerText||'').length>125)continue;
      if(!targets.includes(candidate))targets.push(candidate);
    }
    if(targets.length!==1)
      return {found:targets.length,examples:targets.slice(0,5)
        .map(e=>norm(e.innerText||'').slice(0,95))};
    targets[0].setAttribute('data-jobagent-phone-option','1');
    return {found:1,selectedText:norm(targets[0].innerText||'').slice(0,95)};
  });
}
async function verifyPhone(page){
  const scoped=await phoneWidget(page);
  if(!scoped.ready)return {verified:false,reason:scoped.reason,details:scoped};
  // Positive proof comes ONLY from the dropdown bound to this exact field.
  // The previous code climbed seven ancestors and accidentally accepted
  // +91 from a different part of Workday, causing a false "already selected".
  if(scoped.missing || !scoped.selected)
    return {verified:false,reason:'Country Phone Code dropdown does not display India (+91)',
      details:scoped};
  return {verified:true,method:'selected Country Phone Code dropdown value',details:scoped};
}
async function phoneErrors(page){
  return page.evaluate(()=>{
    const visible=e=>!!e.getClientRects().length;
    const clean=t=>String(t||'').replace(/\s+/g,' ').trim()
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[email]')
      .replace(/\+?\d[\d\s\-()]{8,}\d/g,'[phone]');
    const candidates=[...document.querySelectorAll(
      '[role="alert"],[aria-live="assertive"],[data-automation-id*="error"],[id*="error"]'
    )].filter(visible).map(e=>clean(e.innerText)).filter(x=>x.length>=4&&x.length<250);
    return [...new Set(candidates)].slice(0,12);
  });
}
async function handlePhoneCode(page,before){
  if(!before.fields.some(f=>/^country phone code\s*\*?$/i.test(f.label)))
    fail('Expected phone country code control is missing.');
  const marked=await markPhone(page);
  if(!marked.ready)fail('Cannot identify country phone code: '+marked.reason);
  const initial=await verifyPhone(page);
  if(initial.verified){
    console.log('PHONE CODE: India (+91) was already selected; preserved.');
    return;
  }
  const input=page.locator('input[data-jobagent-phone-search="1"]');
  if(!marked.ready)fail('Phone code dropdown cannot be targeted: '+JSON.stringify(marked));
  if(await input.count()!==1||marked.disabled)fail('Phone code search is not uniquely editable.');
  // Prefer the component's own dropdown trigger if present; it is anchored
  // to the phone-code field, never an unrelated 'Select One' button.
  const trigger=page.locator('[data-jobagent-phone-trigger="1"]');
  if(await trigger.count()===1 && await trigger.isVisible().catch(()=>false)){
    await trigger.click({timeout:4000});
  }else{
    await input.click({timeout:4000});
  }
  // The Workday widget may re-render its search input after opening.
  if(await input.count()!==1){
    await markPhone(page).catch(()=>null);
  }
  let search=page.locator('input[data-jobagent-phone-search="1"]');
  if(await search.count()!==1 || !await search.isVisible().catch(()=>false)){
    const matching=page.locator('input[placeholder="Search"]');
    if(await matching.count()===1 && await matching.isVisible().catch(()=>false))
      search=matching;
  }
  if(await search.count()===1 && await search.isVisible().catch(()=>false) &&
     !await search.isDisabled() &&
     await search.getAttribute('readonly')===null){
    await search.fill('India',{timeout:4000});
  }
  await page.waitForTimeout(600);
  const found=await findIndiaOption(page);
  if(found.found!==1)fail('Could not safely identify a single India (+91) option. '+JSON.stringify(found)+
    ' No unrelated dropdown item was clicked.');
  const choice=page.locator('[data-jobagent-phone-option="1"]');
  if(await choice.count()!==1)fail('Phone code option is no longer unique.');
  await choice.click({timeout:4500});
  await page.waitForTimeout(350);
  const verified=await verifyPhone(page);
  if(!verified.verified){
    console.log('PHONE CODE OPTION CLICKED:',found.selectedText);
    console.log('PHONE CODE CONTROL:',JSON.stringify(verified.details||{}));
    console.log('Selection not proven by UI. Confirm India (+91) manually before continuing.');
    fail('Country phone code has not been positively verified. Save and Continue not clicked.');
  }
  console.log('PHONE CODE: India (+91) selected and verified ('+verified.method+').');
}
async function advanceMyInformation(page,deps,argv=[]){
  const {inspect,prepared,validUrl,config}=deps;
  if(!validUrl(page.url(),true))fail('Wrong Workday application URL.');
  const manifest=prepared(); // Existing audited CV and exact role identity guard.
  const before=await inspect(page);
  if(before.closed||before.password||before.security)
    fail('Application closed or security/login step appeared.');
  if(!before.activeRole||normalize(before.activeRole)!==normalize(manifest.roleTitle))
    fail('Visible Workday job title differs from audited CV.');
  if(normalize(before.view)!=='my information')
    fail('Current section is '+(before.view||'unknown')+
      '. Only My Information is automated currently; no fields modified.');
  if((before.radioGroups||[]).some(q=>!alphabetQuestion(q.question)))
    fail('Unexpected Yes/No question; answer requires separate review.');
  const choices=page.getByRole('button',{name:/^save and continue$/i});
  if(await choices.count()!==1||!await choices.isVisible()||!await choices.isEnabled())
    fail('Unique enabled Save and Continue button not found. No edits.');
  if((before.buttons||[]).some(b=>/^submit(?: application)?$/i.test(b)))
    fail('Final Submit visible; refuses automatic navigation.');
  // Resolve the two requirements Workday itself reported after Save and Continue.
  // Country Phone Code is a search field, not evidence that a choice is missing.
  await handleAlphabet(page,before,argv);
  try {
    await fillDiscoveredRequired(page,argv);
  } catch(e) {
    console.log('WORKDAY VALIDATION ERRORS:',JSON.stringify(
      await phoneErrors(page).catch(()=>[])));
    throw e;
  }
  const after=await inspect(page);
  if(after.closed||!after.activeRole||
     normalize(after.activeRole)!==normalize(manifest.roleTitle)||
     normalize(after.view)!=='my information')
    fail('Page identity/stage changed before Save and Continue; no navigation.');
  const pendingRadio=(after.radioGroups||[]).filter(x=>!x.answered);
  if(pendingRadio.length)fail('Unanswered Yes/No question remains. Navigation blocked.');
  // Workday's Search input for the selected phone code can remain empty;
  // the phone code was verified separately using the selected UI value.
  const pending=(after.requiredPending||[]).filter(x=>
    !/^country phone code\s*\*?$/i.test(x));
  if(pending.length)fail('Other required fields remain: '+pending.join(', '));
  const sourceField=await locate(page,'source'),typeField=await locate(page,'phoneType');
  const expectedType=phoneTypeArg(argv);
  const validType=phoneTypeMatches(typeField.selection,expectedType);
  if(!sourceField.ready||normalize(sourceField.selection)!=='linkedin'||
     !typeField.ready||!validType)
    fail('Required Workday dropdown selections were not retained. No navigation.');
  // Strict navigation policy: any visible, editable, unanswered form field
  // blocks Save and Continue, even if Workday marks it optional.
  // The phone-code search input is an exception only because the dropdown
  // selection has already been verified separately above.
  const remaining=(after.fields||[]).filter(f=>
    !f.filled && !/^country phone code\\s*\\*?$/i.test(f.label||'') &&
    !/^(?:\(unlabelled\)|search)$/i.test(f.label||'') &&
    !/^(?:file|hidden|button|submit)$/i.test(f.type||''));
  const validation=await page.evaluate(()=>{
    const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
    return [...document.querySelectorAll('[aria-invalid="true"],[role="alert"],[data-automation-id*="error"]')]
      .filter(visible).map(e=>(e.innerText||e.getAttribute('aria-label')||'').trim())
      .filter(Boolean).slice(0,12);
  });
  if(remaining.length||validation.length)
    fail('Save and Continue BLOCKED: unanswered or invalid fields require review. '+
      JSON.stringify({remaining:remaining.map(f=>f.label),validation}));
  const button=page.getByRole('button',{name:/^save and continue$/i});
  if(await button.count()!==1||!await button.isVisible()||!await button.isEnabled())
    fail('Save and Continue button changed; no navigation.');
  console.log('CLICKING SAVE AND CONTINUE (never final Submit)...');
  await button.click({timeout:7000});
  let stage=null;
  for(let attempt=0;attempt<12;attempt++){
    await page.waitForTimeout(500);
    const now=await inspect(page);
    if(now.closed)fail('Posting closed immediately after Save and Continue');
    if(now.activeRole&&normalize(now.activeRole)!==normalize(manifest.roleTitle))
      fail('Role title changed after navigation. Stopped.');
    if(now.view&&normalize(now.view)!=='my information'){stage=now;break;}
  }
  if(!stage){
    const last=await inspect(page);
    const pending=(last.requiredPending||[]).join(', ')||'(not detected)';
    const phone=await phoneWidget(page);
    const errors=await phoneErrors(page);
    console.log('PHONE CODE DROPDOWN:',JSON.stringify(phone));
    console.log('WORKDAY VALIDATION ERRORS:',JSON.stringify(errors));
    console.log('DID NOT ADVANCE: Workday still shows My Information.');
    console.log('REMAINING REQUIRED FIELDS:',pending);
    console.log('Please share the current Workday validation messages or screenshot.');
    return {advanced:false,reason:'Still on My Information',pending:last.requiredPending};
  }
  console.log('ADVANCED TO:',stage.view);
  console.log('NEXT SECTION:',JSON.stringify({
    headings:stage.headings,buttons:stage.buttons,
    fields:stage.fields,radioGroups:stage.radioGroups,
    requiredPending:stage.requiredPending
  },null,2));
  console.log('STOPPED BEFORE FINAL SUBMISSION.');
  return {advanced:true,stage:stage.view};
}
module.exports={advanceMyInformation,alphabetQuestion,explicitHistory};
