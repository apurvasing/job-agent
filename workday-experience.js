'use strict';
// Workday JR4941: inspect My Experience, open a uniquely matched section,
// and optionally upload only the exact audited PDF. Never Save/Continue/Submit.
// All display output avoids candidate input values.
const fs=require('node:fs'),path=require('node:path');
const basename=p=>path.basename(p);
const {fillOpenWork}=require('./workday-workfill');
const {addNextWork,addAllRemainingWork}=require('./workday-add-work');
const normalize=s=>String(s||'').toLowerCase().replace(/\s+/g,' ').replace(/[?:*]+$/g,'').trim();
function stop(m){throw Error(m);}
const SECTION_TITLES={
 work:'Work Experience',
 education:'Education',
 languages:'Languages',
 skills:'Skills',
 resume:'Resume',
 certifications:'Certifications',
 websites:'Websites'
};
async function mapExperience(page){
  return page.evaluate(()=>{
    const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
    const txt=e=>String(e?.innerText||e?.getAttribute?.('aria-label')||'')
      .replace(/\s+/g,' ').replace(/[?:*]+$/g,'').trim();
    const classify=s=>{
      const t=s.toLowerCase();
      if(/^(work experience|employment history|professional experience|employment experience)$/.test(t))return 'work';
      if(/^(education|education history|educational background)$/.test(t))return 'education';
      if(/^(languages|language skills)$/.test(t))return 'languages';
      if(/^(skills|professional skills)$/.test(t))return 'skills';
      if(/^(resume|resume\/cv|cv|resume\/cover letter|resume or cv)$/.test(t))return 'resume';
      if(/^(certifications|licenses and certifications|licenses)$/.test(t))return 'certifications';
      if(/^(websites|website|social media|links)$/.test(t))return 'websites';
      return '';
    };
    const nodes=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],legend,p,strong,span,[data-automation-id*="sectionTitle"],[data-automation-id*="sectionHeader"]')]
      .filter(visible).map(e=>({e,t:txt(e),kind:classify(txt(e))})).filter(x=>x.kind);
    const sectionLabels=[];
    for(const x of nodes){
      if(sectionLabels.some(p=>p.kind===x.kind&&p.e.contains(x.e)))continue;
      sectionLabels.push(x);
    }
    const allButtons=[...document.querySelectorAll('button,[role="button"]')].filter(visible);
    const addButtons=allButtons.filter(e=>/^add$/i.test(txt(e)));
    const adds=addButtons.map((button,index)=>{
      // A section heading must precede the button in DOM order. Any other
      // section heading between them is treated as the more relevant label.
      const prior=nodes.filter(x=>!!(x.e.compareDocumentPosition(button)&Node.DOCUMENT_POSITION_FOLLOWING));
      const recent=prior.at(-1)||null;
      let section=recent?.kind||'',confidence='preceding-label';
      // Prefer a field-specific heading in a bounded common ancestor.
      const close=prior.filter(x=>{
        let p=button.parentElement;
        for(let n=0;n<8&&p;n++,p=p.parentElement){
          if(p.contains(x.e) &&
             [...p.querySelectorAll('button,[role="button"]')].filter(b=>visible(b)&&/^add$/i.test(txt(b))).length===1)
            return true;
        }
        return false;
      });
      if(close.length){section=close.at(-1).kind;confidence='shared-section';}
      if(!section)confidence='unmapped';
      button.setAttribute('data-jobagent-experience-add',String(index));
      return {index,section,confidence,nearbyTitle:recent?.t||'(not detected)'};
    });
    // Inspect fields but never print their values. Workday often hides
    // file inputs behind a styled upload button.
    const label=e=>{
      const labs=[...(e.labels||[])].map(l=>txt(l)).filter(Boolean);
      if(labs.length===1)return labs[0];
      if(e.getAttribute('aria-label'))return e.getAttribute('aria-label');
      let p=e.parentElement;
      for(let n=0;n<3&&p;n++,p=p.parentElement){
        const ls=[...p.querySelectorAll('label')].filter(visible);
        if(ls.length===1&&p.querySelectorAll('input,textarea,select').length===1)return txt(ls[0]);
      }
      return '';
    };
    const fields=[...document.querySelectorAll('input:not([type="hidden"]),textarea,select')]
      .filter(visible).slice(0,100).map(e=>({
        label:label(e).slice(0,90)||'(unlabelled)',type:e.type||e.tagName.toLowerCase(),
        required:!!e.required||e.getAttribute('aria-required')==='true',
        filled:e.type==='checkbox'||e.type==='radio'?!!e.checked:!!String(e.value||'').trim()
      }));
    const files=[...document.querySelectorAll('input[type="file"]')].map((e,i)=>{
      e.setAttribute('data-jobagent-experience-file',String(i));
      let associated=false,hint='';
      const id=e.id;
      const labs=[...(e.labels||[])];
      if(labs.some(l=>/resume|curriculum vitae|\bcv\b|upload/i.test(txt(l))))associated=true;
      for(let p=e.parentElement,depth=0;depth<7&&p;depth++,p=p.parentElement){
        const hs=[...p.querySelectorAll('h1,h2,h3,h4,h5,legend,[role="heading"]')].filter(visible).map(txt);
        if(hs.some(t=>/resume|curriculum vitae|\bcv\b/i.test(t))){
          associated=true;hint=hs.filter(t=>/resume|curriculum vitae|\bcv\b/i.test(t)).at(-1);break;
        }
        if(p.querySelectorAll('input[type="file"]').length>1)break;
      }
      return {index:i,associated,sectionHint:hint||'(not detected)',
        accept:(e.accept||'').slice(0,90),multiple:!!e.multiple,
        attachedFileCount:e.files?.length||0};
    });
    const buttons=allButtons.map(e=>txt(e)).filter(Boolean).slice(0,35);
    return {sectionHeadings:[...new Set(nodes.map(x=>x.t))].slice(0,25),adds,fields,files,buttons};
  });
}
async function checkStage(page,deps){
  const {inspect,prepared,validUrl}=deps;
  if(!validUrl(page.url(),true))stop('Workday JR4941 URL mismatch.');
  const manifest=prepared();
  const state=await inspect(page);
  if(state.closed||state.password||state.security)
    stop('Workday is closed or requires login/verification.');
  if(normalize(state.activeRole)!==normalize(manifest.roleTitle))
    stop('Current Workday title differs from audited CV target.');
  if(normalize(state.view)!=='my experience')
    stop('Current Workday stage is not My Experience: '+state.view);
  if((state.buttons||[]).some(b=>/^submit(?: application)?$/i.test(b)))
    stop('Final Submit control detected. Never automate submission.');
  return {manifest,state};
}
async function openWorkExperience(page){
  const before=await mapExperience(page);
  const candidates=before.adds.filter(a=>a.section==='work');
  if(candidates.length!==1)
    stop('Work Experience Add button cannot be uniquely identified: '+
      JSON.stringify({sections:before.sectionHeadings,adds:before.adds})+
      '. No Add button clicked.');
  const match=candidates[0];
  const trigger=page.locator('[data-jobagent-experience-add="'+match.index+'"]');
  if(await trigger.count()!==1||!await trigger.isVisible()||!await trigger.isEnabled())
    stop('Work Experience Add button is not available.');
  console.log('OPENING WORK EXPERIENCE (section-labelled Add only)...');
  await trigger.click({timeout:7000});
  await page.waitForTimeout(350);
  return mapExperience(page);
}
async function openEducation(page){
  const before=await mapExperience(page);
  // Never create a duplicate while any Education field editor is already open.
  if(before.fields.some(f=>/^(school|university|institution|degree|field of study|grade|gpa)$/i.test(f.label)))
    stop('Education editor already open; refusing duplicate Add.');
  const candidates=before.adds.filter(a=>a.section==='education');
  if(candidates.length!==1)
    stop('Education Add is not uniquely identified: '+JSON.stringify({headings:before.sectionHeadings,adds:before.adds}));
  // Workday can replace an Add control between inspection and click.
  // Locate the unique Education Add directly, using its bounded section
  // heading; never use the numeric index of an Add in another section.
  const probe=await page.evaluate(()=>{
    const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
    const tidy=e=>String(e?.innerText||e?.getAttribute?.('aria-label')||'').replace(/\\s+/g,' ').trim();
    const buttons=[...document.querySelectorAll('button,[role="button"]')]
      .filter(e=>/^add$/i.test(tidy(e)));
    const headings=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,legend,[role="heading"],span,strong')]
      .filter(visible).filter(e=>/^(Education|Certifications|Websites|Skills|Work Experience)$/i.test(tidy(e)));
    const matches=buttons.filter(button=>{
      const previous=headings.filter(h=>!!(h.compareDocumentPosition(button)&Node.DOCUMENT_POSITION_FOLLOWING));
      return /^Education$/i.test(tidy(previous.at(-1)));
    });
    document.querySelectorAll('[data-jobagent-education-add-target]')
      .forEach(e=>e.removeAttribute('data-jobagent-education-add-target'));
    if(matches.length===1)matches[0].setAttribute('data-jobagent-education-add-target','1');
    return {matches:matches.length,visible:matches.map(visible),
      disabled:matches.map(e=>!!e.disabled),tag:matches.map(e=>e.tagName)};
  });
  if(probe.matches!==1)stop('Education Add not uniquely identified in DOM: '+JSON.stringify(probe));
  const trigger=page.locator('[data-jobagent-education-add-target="1"]');
  if(await trigger.count()!==1)stop('Education Add DOM locator changed; no click.');
  // Hidden-but-attached buttons can be an animation artifact; avoid force.
  await trigger.waitFor({state:'visible',timeout:4000}).catch(()=>{});
  if(!await trigger.isVisible()||!await trigger.isEnabled())
    stop('Education Add is hidden or disabled: '+JSON.stringify(probe));
  await trigger.click({timeout:7000});
  await page.waitForTimeout(350);
  const after=await mapExperience(page);
  console.log('EDUCATION EDITOR OPENED:',JSON.stringify(after));
  console.log('Education answers must be verified against audited CV; nothing submitted.');
  return after;
}
async function uploadAuditedCV(page,manifest){
  // File inputs may clear after upload while the Workday attachment remains
  // visible in the page. Check the actual uploaded filename before reattaching.
  const alreadyShown=await page.evaluate(()=>{
    const name='Apurva_Singh_CV.pdf';
    const text=document.body.innerText||'';
    return text.includes(name);
  });
  if(alreadyShown){
    console.log('AUDITED CV ALREADY LISTED; skipping duplicate upload.');
    return {status:'already-listed-no-duplicate'};
  }
  const existing=await mapExperience(page);
  const fileSlots=existing.files;
  if(fileSlots.some(x=>x.attachedFileCount>0)){
    console.log('FILE SLOT ALREADY CONTAINS AN ATTACHMENT; not overwriting.');
    return {status:'attachment-present-not-overwritten'};
  }
  let choices=fileSlots.filter(x=>x.associated);
  // If there is just one file input on My Experience and no explicit
  // contextual label, still require manual review rather than guessing.
  if(choices.length!==1){
    // Workday uses a hidden <input type="file" multiple> behind "Select files".
    // The multiple attribute permits ONE file as well and must not block CV upload.
    // Only fall back when there is exactly one file input anywhere on this
    // identity-verified page and it explicitly permits PDF or has no accept filter.
    if(fileSlots.length===1 &&
       (!fileSlots[0].accept||fileSlots[0].accept.toLowerCase().includes('pdf')))
      choices=[fileSlots[0]];
    else stop('Audited resume upload field not uniquely identified: '+
      JSON.stringify(fileSlots)+'. No file uploaded.');
  }
  const pdf=manifest.cvPath;
  if(!pdf||!fs.existsSync(pdf)||fs.statSync(pdf).size<1000||!/^Apurva_Singh_CV\.pdf$/i.test(basename(pdf)))
    stop('Audited PDF is missing or invalid; upload blocked.');
  const item=page.locator('input[data-jobagent-experience-file="'+choices[0].index+'"]');
  if(await item.count()!==1)stop('Resume upload field changed; no upload.');
  // Check the actual file signature rather than trusting a .pdf extension.
  const fd=fs.openSync(pdf,'r'),header=Buffer.alloc(5);
  try{if(fs.readSync(fd,header,0,5,0)!==5||header.toString()!=='%PDF-')
    stop('Audited CV is not a PDF; no upload.');}
  finally{fs.closeSync(fd);}
  // setInputFiles works with hidden Workday inputs and accepts a one-file list
  // even when the HTML input has multiple=true.
  await item.setInputFiles([pdf],{timeout:7000});
  await page.waitForTimeout(600);
  const proof=await page.evaluate(filename=>{
    const names=[...document.querySelectorAll('input[type="file"]')].flatMap(e=>
      [...(e.files||[])].map(f=>f.name));
    const text=document.body.innerText||'';
    return {fileSelected:names.includes(filename),
      listedInPage:text.includes(filename)};
  },basename(pdf));
  if(!proof.fileSelected&&!proof.listedInPage)
    stop('PDF selection attempted, but page did not confirm the filename. Review upload manually.');
  console.log('AUDITED CV ATTACHMENT VISIBLE:',basename(pdf),
    '| fileSelected:',proof.fileSelected,
    '| listedInPage:',proof.listedInPage);
  console.log('Upload visibility is not proof the employer received the file.');
  return {status:'attachment-visible'};
}
async function inspectSkills(page){
 const state=await mapExperience(page);
 const skillsAdds=state.adds.filter(a=>a.section==='skills');
 const skillFields=state.fields.filter(f=>/skill/i.test(f.label));
 console.log('SKILLS FIELD DISCOVERY:',JSON.stringify({adds:skillsAdds,fields:skillFields}));
 return {adds:skillsAdds,fields:skillFields};
}
async function experience(page,deps,argv=[]){
  const allowed=new Set(['--open-work','--open-education','--upload-cv','--fill-work','--add-next-work','--add-all-work','--setup']);
  if(argv.some(a=>!allowed.has(a)&&!/^--work-index=\d+$/.test(a)))
    stop('Usage: --experience [--open-work | --open-education | --upload-cv | --fill-work | --add-next-work | --add-all-work] [--work-index=N]');
  if(argv.some(a=>/^--work-index=/.test(a))&&!argv.includes('--fill-work'))
    stop('--work-index is permitted only with --fill-work.');
  const actions=['--open-work','--open-education','--upload-cv','--fill-work','--add-next-work','--add-all-work','--setup']
    .filter(x=>argv.includes(x));
  if(actions.length>1)
    stop('Choose only ONE My Experience action per command.');
  if(argv.some(a=>/^--work-index=/.test(a))&&!argv.includes('--fill-work'))
    stop('--work-index is permitted only with --fill-work.');
  const {manifest}=await checkStage(page,deps);
  console.log('MY EXPERIENCE: JR4941 | audited CV confirmed');
  let result=await mapExperience(page);
  if(argv.includes('--setup')){
    // One safe workflow: complete CV-backed employment history, attach the
    // audited PDF, then open Education for verified manual entry.
    // Never continue after a partial work-history write.
    const work=await addAllRemainingWork(page,{...deps,checkStage});
    const unresolved=[];
    if(!work.done){
      unresolved.push({section:'Work Experience',reason:'Incomplete work dates or fields',details:work});
      console.log('WORK HISTORY NEEDS REVIEW; continuing independent sections without submitting:',JSON.stringify(work));
    }
    await checkStage(page,deps);
    let resume;
    try{resume=await uploadAuditedCV(page,manifest);}
    catch(e){unresolved.push({section:'Resume/CV',reason:String(e.message||e)});resume={status:'needs-review'};}
    await checkStage(page,deps);
    const edu=await mapExperience(page);
    let educationStatus='needs-review';
    if(edu.fields.some(f=>/^(school|university|institution|degree|field of study|grade|gpa)$/i.test(f.label))){
      console.log('EDUCATION FORM ALREADY OPEN; no second Add clicked.');
      educationStatus='open-unverified';
    }else{
      try{await openEducation(page);educationStatus='open-unverified';}
      catch(e){unresolved.push({section:'Education',reason:String(e.message||e)});}
    }
    let educationDiscovery=null;
    try{
      const education=await require('./workday-education-fill').fillEducation(page);
      educationDiscovery=education.discovery||null;
      if(education.unresolved.length)
        unresolved.push({section:'Education',reason:'Education fields require verification',details:education.unresolved});
    }catch(e){
      unresolved.push({section:'Education',reason:'Education fill unavailable: '+String(e.message||e)});
    }
    // Education can display only the first editor until Add Another is clicked.
    // Unlike page navigation, this adds a second unsaved Education card.
    // Never add if two school editors already exist or identity is ambiguous.
    try{
      const educationCards=await page.evaluate(()=>{
        const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
        const field=e=>[...(e.labels||[])].some(l=>/^School or University\s*\*?$/i.test(l.innerText.trim()));
        return [...document.querySelectorAll('input')].filter(e=>vis(e)&&field(e)).length;
      });
      console.log('EDUCATION SECOND-CARD CHECK:',JSON.stringify({visibleSchoolEditors:educationCards}));
      if(educationCards===1){
        const add=await page.evaluate(()=>{
          const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
          const t=e=>String(e.innerText||e.getAttribute('aria-label')||'').replace(/\s+/g,' ').trim();
          const buttons=[...document.querySelectorAll('button,[role="button"]')].filter(vis)
            .filter(e=>/^Add Another$/i.test(t(e)));
          const sections=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],legend,span,strong')]
            .filter(vis).filter(e=>/^(Education|Work Experience|Certifications|Websites|Skills)$/i.test(t(e)));
          const matching=buttons.filter(b=>{
            const before=sections.filter(h=>!!(h.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING));
            return /^Education$/i.test(t(before.at(-1)));
          });
          document.querySelectorAll('[data-jobagent-education-add-another]').forEach(e=>
            e.removeAttribute('data-jobagent-education-add-another'));
          if(matching.length===1)matching[0].setAttribute('data-jobagent-education-add-another','1');
          return {buttons:buttons.length,educationButtons:matching.length};
        });
        if(add.educationButtons===1){
          const button=page.locator('[data-jobagent-education-add-another="1"]');
          if(await button.count()===1 && await button.isVisible() && await button.isEnabled()){
            await button.click({timeout:6000});
            await page.waitForTimeout(350);
            const count=await page.evaluate(()=>[...document.querySelectorAll('input')]
              .filter(e=>!!e.getClientRects().length && [...(e.labels||[])]
                .some(l=>/^School or University\s*\*?$/i.test(l.innerText.trim()))).length);
            if(count===2){
              console.log('EDUCATION 2 OPENED: unique Education Add Another; no page navigation.');
              const second=await require('./workday-education-fill').fillEducation(page);
              educationDiscovery=second.discovery||educationDiscovery;
              if(second.unresolved.length)unresolved.push({section:'Education',reason:'Second education review',details:second.unresolved});
            }else unresolved.push({section:'Education',reason:'Education Add Another clicked but two editors not verified',count});
          }else unresolved.push({section:'Education',reason:'Education Add Another is hidden or disabled',add});
        }else unresolved.push({section:'Education',reason:'Education Add Another not uniquely identified',add});
      }else if(educationCards!==2){
        unresolved.push({section:'Education',reason:'Unable to determine opened Education cards',visibleSchoolEditors:educationCards});
      }
    }catch(e){unresolved.push({section:'Education',reason:'Second education card could not be safely opened: '+String(e.message||e)});}
    const skills=await inspectSkills(page);
    try{
      const suggested=await require('./workday-ai-skills').suggest();
      console.log('SKILLS READY FOR FORM MATCHING:',suggested.length,
        '| only CV-supported candidates; no unverified skill entered.');
      if(!skills.fields.some(x=>/^Type to Add Skills$/i.test(x.label)))
        unresolved.push({section:'Skills',reason:'No uniquely mapped Type to Add Skills input'});
      else{
        const selected=await require('./workday-select-skills').selectSkills(page,suggested);
        if(selected.unresolved.length)
          unresolved.push({section:'Skills',reason:'Some skills could not be uniquely added and verified',details:selected.unresolved});
      }
    }catch(e){unresolved.push({section:'Skills',reason:String(e.message||e)});}
    if(educationDiscovery)console.log('EDUCATION DIAGNOSTIC SUMMARY:',JSON.stringify(educationDiscovery));
    console.log('WORKDAY SETUP:',JSON.stringify({work,resume,education:educationStatus,educationDiscovery,unresolved,navigationAllowed:false,submitted:false}));
    console.log('STOPPED BEFORE SAVE AND CONTINUE OR FINAL SUBMISSION.');
    return {work,resume,education:educationStatus,unresolved,navigationAllowed:false,submitted:false};
  }
  if(argv.includes('--add-next-work')||argv.includes('--add-all-work')){
    const actionDeps={...deps,checkStage};
    const result=argv.includes('--add-all-work')
      ? await addAllRemainingWork(page,actionDeps)
      : await addNextWork(page,actionDeps);
    console.log('WORK HISTORY PROGRESS:',JSON.stringify(result));
    console.log('STOPPED BEFORE SAVE AND CONTINUE OR FINAL SUBMISSION.');
    return result;
  }
  if(argv.includes('--fill-work')){
    const filled=await fillOpenWork(page,{...deps,checkStage},
      argv.filter(a=>/^--work-index=/.test(a)));
    console.log('WORK HISTORY RESULT:',JSON.stringify(filled));
    console.log('STOPPED BEFORE SAVE AND CONTINUE OR FINAL SUBMISSION.');
    return filled;
  }
  console.log('SECTION MAP:',JSON.stringify(result,null,2));
  if(argv.includes('--upload-cv')){
    await uploadAuditedCV(page,manifest);
    result=await mapExperience(page);
  }
  if(argv.includes('--open-education'))return openEducation(page);
  if(argv.includes('--open-work')){
    // Open only after successfully rechecking the active stage.
    await checkStage(page,deps);
    const current=await mapExperience(page);
    if(current.fields.some(f=>/^(company|job title|position title|employer)$/i.test(f.label)))
      stop('Work Experience form already appears open; do not add a duplicate. Share the fields.');
    result=await openWorkExperience(page);
    console.log('WORK EXPERIENCE FORM:',JSON.stringify(result,null,2));
  }
  console.log('STOPPED BEFORE SAVE AND CONTINUE OR FINAL SUBMISSION.');
  return result;
}
module.exports={experience,mapExperience,checkStage,SECTION_TITLES,openEducation,inspectSkills};
