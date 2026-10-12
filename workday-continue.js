'use strict';
// One safe Workday stage transition. No model calls, file uploads,
// account creation, or final submission. Explicit human answer required
// for past Alphabet employment; never infer it from a CV.
const readline=require('node:readline');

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

async function markPhone(page){
  return page.evaluate(()=>{
    const visible=e=>!!e.getClientRects().length;
    const label=e=>{
      const labels=[...(e.labels||[])].map(l=>l.innerText.trim()).filter(Boolean);
      if(labels.length===1)return labels[0];
      if(e.getAttribute('aria-label'))return e.getAttribute('aria-label');
      let p=e.parentElement;
      for(let i=0;i<3&&p;i++,p=p.parentElement){
        const labs=[...p.querySelectorAll('label')];
        if(labs.length===1&&p.querySelectorAll('input,textarea,select').length===1)
          return labs[0].innerText.trim();
      }
      return '';
    };
    const inputs=[...document.querySelectorAll('input')].filter(visible);
    const candidates=inputs.filter(e=>/^country phone code\s*\*?$/i.test(label(e).trim()));
    if(candidates.length!==1)return {ready:false,reason:'Phone code input not uniquely labelled',found:candidates.length};
    const e=candidates[0];
    e.setAttribute('data-jobagent-phone-search','1');
    let p=e.parentElement;
    for(let i=0;i<6&&p;i++,p=p.parentElement){
      const labelText=(p.innerText||'').slice(0,450);
      if(!/country phone code/i.test(labelText))continue;
      const buttons=[...p.querySelectorAll('button,[role="button"]')].filter(visible)
        .filter(b=>/^select one$/i.test((b.innerText||b.getAttribute('aria-label')||'').trim()));
      if(buttons.length===1){
        buttons[0].setAttribute('data-jobagent-phone-trigger','1');
        break;
      }
    }
    return {ready:true,readonly:!!e.readOnly,disabled:!!e.disabled,
      placeholder:e.getAttribute('placeholder')||'',existingSelection:e.value};
  });
}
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
  return page.evaluate(()=>{
    const vis=e=>!!e.getClientRects().length;
    const norm=t=>String(t||'').replace(/\s+/g,' ').trim();
    const anchors=[...document.querySelectorAll('input[data-jobagent-phone-search="1"],label,[role="group"]')]
      .filter(vis).filter(e=>e.matches('input[data-jobagent-phone-search="1"]') ||
        /^country phone code\s*\*?$/i.test(norm(e.innerText||'')));
    for(const anchor of anchors){
      let p=anchor.parentElement;
      for(let i=0;i<7&&p;i++,p=p.parentElement){
        const str=norm(p.innerText||'');
        if(!/country phone code/i.test(str)||str.length>450)continue;
        const buttons=[...p.querySelectorAll('button,[role="button"]')].filter(vis);
        const chosen=buttons.some(b=>/\+\s*91\b/.test(norm(b.innerText||'')));
        if(chosen)return {verified:true,method:'selected +91 in phone code control'};
        const fields=[...p.querySelectorAll('input')].filter(vis);
        if(fields.some(e=>/\+\s*91\b/.test(String(e.value||'')) &&
           (!e.placeholder||!/search/i.test(e.placeholder))))
          return {verified:true,method:'bound +91 in phone code field'};
        const selected=[...p.querySelectorAll('[aria-selected="true"],[data-automation-id*="selected"]')]
          .filter(vis).some(e=>/\+\s*91\b/.test(norm(e.innerText||'')));
        if(selected)return {verified:true,method:'selected +91 value in phone code field'};
      }
    }
    return {verified:false,reason:'Unable to verify +91 in selected phone-code control'};
  });
}
async function handlePhoneCode(page,before){
  if(!before.fields.some(f=>/^country phone code\s*\*?$/i.test(f.label)))
    fail('Expected phone country code control is missing.');
  const marked=await markPhone(page);
  if(!marked.ready)fail('Cannot identify country phone code: '+marked.reason);
  if((await verifyPhone(page)).verified){
    console.log('PHONE CODE: India (+91) was already selected; preserved.');
    return;
  }
  const input=page.locator('input[data-jobagent-phone-search="1"]');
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
  await handleAlphabet(page,before,argv);
  await handlePhoneCode(page,before);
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
  if(!(await verifyPhone(page)).verified)
    fail('Phone code could not be reverified before Save and Continue.');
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
