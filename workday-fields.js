'use strict';
// Known Workday JR4941 My Information drop-downs. No API calls, CV
// changes, guessing an answer, or final submission.
// Never click a "Select One" button unless it is uniquely associated
// with the exact field label on the same form.
const KEYS={
  source:{label:'How Did You Hear About Us?',answer:'LinkedIn',choices:['linkedin']},
  phoneType:{label:'Phone Device Type',answer:'Mobile',choices:['mobile','mobile phone','cell phone','cellular','cell/mobile']}
};
const norm=v=>String(v||'').toLowerCase().replace(/\u00a0/g,' ').replace(/\s+/g,' ').replace(/[?*:\s]+$/g,'').trim();
const stop=v=>{throw new Error(v);};
function phoneTypeArg(argv){
  const args=argv.filter(x=>x.startsWith('--phone-type='));
  if(args.length!==1||!['mobile','home','work'].includes(String(args[0].split('=')[1]||'').toLowerCase()))
    stop('Confirm your actual phone type with --phone-type=mobile (or home/work).');
  return String(args[0].split('=')[1]).toLowerCase();
}
function explicitSource(argv){
  const flags=argv.filter(x=>x.startsWith('--source='));
  if(flags.length>1)stop('Pass --source at most once.');
  const v=flags.length?String(flags[0].split('=')[1]).toLowerCase():'linkedin';
  if(v!=='linkedin')stop('Only the user-provided LinkedIn application source is supported.');
  return v;
}
// Treat the site's Cell/Mobile label as Mobile, but never infer
// Mobile from an unrelated home/work answer.
function phoneTypeMatches(selection,requested){
  if(!['mobile','home','work'].includes(requested))return false;
  if(requested==='mobile')
    return KEYS.phoneType.choices.some(choice=>norm(choice)===norm(selection));
  return norm(selection)===requested;
}
async function locate(page,key){
  if(!KEYS[key])stop('Unknown field key.');
  return page.evaluate(({key,label})=>{
    const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
    const trim=v=>String(v||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').replace(/[?*:\s]+$/g,'').trim();
    const wanted=trim(label).toLowerCase();
    const labels=[...document.querySelectorAll('label,legend,[data-automation-id="formFieldLabel"],[data-automation-id="formLabel"]')]
      .filter(vis).filter(e=>trim(e.innerText).toLowerCase()===wanted);
    // In some Workday versions the label is only a span, not a native label.
    if(!labels.length){
      labels.push(...[...document.querySelectorAll('span,div')]
        .filter(vis).filter(e=>trim(e.innerText).toLowerCase()===wanted)
        .filter(e=>![...e.children].some(c=>trim(c.innerText).toLowerCase()===wanted))
        .slice(0,4));
    }
    const diagnostic=[];
    let best=null;
    for(const lab of labels){
      let p=lab.parentElement;
      for(let depth=0;depth<9&&p;depth++,p=p.parentElement){
        const text=trim(p.innerText).slice(0,240);
        if(!text.toLowerCase().includes(wanted))continue;
        const btn=[...p.querySelectorAll('button,[role="button"]')].filter(vis);
        const buttonNames=btn.map(b=>trim(b.innerText||b.getAttribute('aria-label'))).filter(Boolean);
        if(depth<5)diagnostic.push({depth,buttons:buttonNames.slice(0,6),fieldLabel:label,
          container:(p.getAttribute('data-automation-id')||'').slice(0,60)});
        // The smallest enclosing field with ONE control. Never select
        // from a parent containing multiple "Select One" controls.
        if(btn.length!==1)continue;
        if(text.length>320)continue;
        const otherLabels=[...p.querySelectorAll('label,[data-automation-id="formFieldLabel"]')]
          .filter(vis).filter(e=>trim(e.innerText)!==''&&e!==lab)
          .filter(e=>/^(?:how did you hear about us|phone device type|country phone code)$/i
            .test(trim(e.innerText))&&trim(e.innerText).toLowerCase()!==wanted);
        if(otherLabels.length)continue;
        const button=btn[0];
        const name=trim(button.innerText||button.getAttribute('aria-label'));
        if(/^(?:save and continue|submit(?: application)?|back|previous)$/i.test(name))continue;
        if(!best||depth<best.depth)best={button,name,depth,text};
        break;
      }
    }
    if(!best)return {ready:false,reason:'Could not uniquely bind this label to its dropdown',
      label,labelsFound:labels.length,candidates:diagnostic.slice(0,8)};
    best.button.setAttribute('data-jobagent-workday-field',key);
    return {ready:true,label,selection:best.name.slice(0,90),
      empty:/^select one$|^choose$|^select$/i.test(best.name),candidateCount:1};
  },{key,label:KEYS[key].label});
}
async function options(page,expected){
  return page.evaluate(({expected})=>{
    const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&
      getComputedStyle(e).display!=='none';
    const clean=t=>String(t||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
    const normalize=t=>clean(t).toLowerCase();
    const opts=[...document.querySelectorAll(
      '[role="option"],[data-automation-id="promptOption"],[data-automation-id="promptOptionItem"],li[role="option"],[role="listbox"] li'
    )].filter(vis);
    // Prefer child-most option nodes, avoiding duplicate nested wrappers.
    const leaf=opts.filter(e=>!opts.some(x=>x!==e&&e.contains(x) &&
      clean(x.innerText)===clean(e.innerText)));
    const seen=new Set(),names=[],matches=[];
    for(const opt of leaf){
      const n=clean(opt.innerText||opt.getAttribute('aria-label')||'');
      if(!n||n.length>110)continue;
      if(!seen.has(normalize(n))){names.push(n.slice(0,90));seen.add(normalize(n));}
      if(expected.some(x=>normalize(n)===normalize(x))){
        matches.push(opt);
      }
    }
    if(matches.length===1)matches[0].setAttribute('data-jobagent-workday-option','1');
    return {found:matches.length,choices:names.slice(0,24)};
  },{expected});
}
async function choose(page,key,acceptable){
  const config=KEYS[key];
  if(!config)stop('Invalid dropdown key '+key);
  let field=await locate(page,key);
  if(!field.ready)stop('DROPDOWN '+config.label+': '+JSON.stringify(field));
  const answers=acceptable.map(norm);
  if(answers.includes(norm(field.selection))){
    console.log('DROPDOWN PRESERVED:',config.label,'=',field.selection);
    return field.selection;
  }
  // A nonempty existing choice is user data: never overwrite automatically.
  if(!field.empty && field.selection && norm(field.selection)!=='select one')
    stop('DROPDOWN '+config.label+' already has a different answer ('+
      field.selection+'). Review manually; nothing overwritten.');
  const button=page.locator('[data-jobagent-workday-field="'+key+'"]');
  if(await button.count()!==1||!await button.isVisible()||!await button.isEnabled())
    stop('DROPDOWN '+config.label+': trigger is not unique and enabled.');
  await button.click({timeout:5000});
  await page.waitForTimeout(320);
  let o=await options(page,acceptable);
  if(o.found!==1){
    console.log('DROPDOWN OPTIONS:',config.label,JSON.stringify(o.choices));
    stop('DROPDOWN '+config.label+': expected '+acceptable.join(' / ')+
      ' was not a unique visible option; stopped without guessing.');
  }
  const choice=page.locator('[data-jobagent-workday-option="1"]');
  if(await choice.count()!==1||!await choice.isVisible())
    stop('DROPDOWN '+config.label+': chosen option is no longer visible.');
  await choice.click({timeout:5000});
  await page.waitForTimeout(320);
  field=await locate(page,key);
  if(!field.ready||!answers.includes(norm(field.selection)))
    stop('DROPDOWN '+config.label+': selection not confirmed. '+
      JSON.stringify(field));
  console.log('DROPDOWN VERIFIED:',config.label,'=',field.selection);
  return field.selection;
}
async function fillDiscoveredRequired(page,argv){
  explicitSource(argv);
  const phoneType=phoneTypeArg(argv); // explicit confirmation, never assume
  await choose(page,'source',KEYS.source.choices);
  const targets=phoneType==='mobile'?KEYS.phoneType.choices:[phoneType];
  await choose(page,'phoneType',targets);
  return {source:'LinkedIn',phoneType};
}
module.exports={fillDiscoveredRequired,locate,choose,phoneTypeArg,phoneTypeMatches,explicitSource,KEYS};
