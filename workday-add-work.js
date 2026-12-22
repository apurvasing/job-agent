'use strict';
// Add ONE next CV-backed Workday Work Experience entry at a time.
// Explicitly permitted only on My Experience. Never uses list indices of
// unrelated Add buttons, never deletes, overwrites, navigates, or submits.
const {safeRecord,fillOpenWork}=require('./workday-workfill');
const {matches}=require('./workday-date-controls');
const {openEmptyWorkSection}=require('./workday-work-state');
const norm=s=>String(s||'').normalize('NFKC').replace(/\u00a0/g,' ')
 .replace(/[\u2010-\u2015]/g,'-').replace(/[^\p{L}\p{N}]+/gu,' ')
 .replace(/\s+/g,' ').trim().toLowerCase();
function fail(m){throw Error(m);}
function recordList(){
 const first=safeRecord(0);
 if(first.total<1||first.total>20)fail('Audited CV has an unexpected employment record count.');
 return Array.from({length:first.total},(_,i)=>safeRecord(i));
}
async function inspectWorkCards(page){
 return page.evaluate(()=>{
  const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const tidy=t=>String(t||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
  const label=e=>{
    const labels=[...(e.labels||[])].map(l=>tidy(l.innerText)).filter(Boolean);
    if(labels.length===1)return labels[0];
    if(e.getAttribute('aria-label'))return tidy(e.getAttribute('aria-label'));
    let p=e.parentElement;
    for(let i=0;i<3&&p;i++,p=p.parentElement){
      const labels=[...p.querySelectorAll('label')].filter(vis);
      if(labels.length===1&&p.querySelectorAll('input,textarea,select').length===1)
        return tidy(labels[0].innerText);
    }
    return '';
  };
  const byName=(root,name)=>[...root.querySelectorAll('input,textarea,select')]
    .filter(vis).filter(e=>label(e).replace(/\*$/,'').trim().toLowerCase()===name.toLowerCase());
  const titles=[...document.querySelectorAll('input')].filter(vis).filter(e=>
    /^job title\s*\*?$/i.test(label(e)));
  const cards=[];
  for(const title of titles){
    let root=null;
    for(let p=title.parentElement,depth=0;p&&depth<15;p=p.parentElement,depth++){
      if(byName(p,'Job Title').length!==1)continue;
      if(byName(p,'Company').length!==1)continue;
      if(byName(p,'Role Description').length!==1)continue;
      if(byName(p,'I currently work here').length!==1)continue;
      root=p;break;
    }
    if(!root)continue;
    if(cards.some(c=>c.root===root))continue;
    cards.push({root,titleInput:byName(root,'Job Title')[0]});
  }
  // Never leave stale markers or duplicate card IDs from a prior invocation.
  document.querySelectorAll('[data-jobagent-work-entry-target],[data-jobagent-work-card]')
    .forEach(e=>{
      e.removeAttribute('data-jobagent-work-entry-target');
      e.removeAttribute('data-jobagent-work-card');
    });
  return {
    inputCount:titles.length,
    cards:cards.map((c,i)=>{
      c.root.setAttribute('data-jobagent-work-card',String(i));
      const field=name=>byName(c.root,name)[0]||null;
      const month=byName(c.root,'Month'),year=byName(c.root,'Year');
      return {index:i,title:tidy(field('Job Title')?.value),
        company:tidy(field('Company')?.value),
        roleDescriptionFilled:!!tidy(field('Role Description')?.value),
        current:!!field('I currently work here')?.checked,
        months:month.map(e=>tidy(e.value)).slice(0,2),
        years:year.map(e=>tidy(e.value)).slice(0,2),
        datePairCount:Math.min(month.length,year.length)};
    })
  };
 });
}
// Explicit user-confirmed role titles override older Workday display names.
// Company aliases identify the record but NEVER justify retaining a wrong title.
const STRICT_TITLES=[
 {cvCompany:'junglee games',workdayCompanies:['junglee games'],title:'Senior Product Manager'},
 {cvCompany:'amadeus',workdayCompanies:['amadeus'],title:'Product Manager'},
 {cvCompany:'spicejet airlines spicetech',workdayCompanies:['spicejet','spicejet airlines spicetech'],title:'Senior Product Manager'},
 {cvCompany:'bare anatomy onesto labs',workdayCompanies:['bare anatomy','bare anatomy onesto labs'],title:'Product Manager'},
 {cvCompany:'ezkarma formerly zenten',workdayCompanies:['ezkarma'],title:'Product Manager'},
 {cvCompany:'pandora it solutions',workdayCompanies:['pandora it solutions','pandora it solutions pvt ltd'],title:'Software Engineer'}
];
function strictTitleFor(record){
 return STRICT_TITLES.find(x=>norm(record.company)===x.cvCompany)?.title||null;
}
function identityMatch(card,record){
 // Exact identities remain valid for all employers, including legacy test
 // records. The strict-title rules govern the value written to Workday.
 if(norm(card.company)===norm(record.company)&&norm(card.title)===norm(record.title))
   return true;
 const rule=STRICT_TITLES.find(x=>norm(record.company)===x.cvCompany);
 if(rule && (norm(card.company)===norm(record.company) || rule.workdayCompanies.includes(norm(card.company)))){
   const allowed=rule.cvCompany==='junglee games'
    ?['senior product manager gaming ai salesforce and saas','senior product manager']
    :rule.cvCompany==='amadeus'
    ?['product owner tech transaction','product manager tech transaction outpayce',
      'product manager','product owner']
    :rule.cvCompany==='spicejet airlines spicetech'
      ?['sr product owner tech product manager','sr product manager tech product manager',
        'senior product manager']
      :rule.cvCompany==='bare anatomy onesto labs'
        ?['sr tech growth product manager','sr tech growth product manager start up fmcg','product manager']
      :rule.cvCompany==='ezkarma formerly zenten'
        ?['tech growth product manager start up data research and gaming','product manager']
        :['jr developer software engineer start up saas','jr developer software engineer','software engineer'];
   return allowed.includes(norm(card.title));
 }
 // Only known equivalent registered business names may differ.
 return (norm(card.company)==='ezkarma' &&
         norm(record.company)==='ezkarma formerly zenten' &&
         norm(card.title)===norm(record.title)) ||
        (norm(card.company)==='pandora it solutions pvt ltd' &&
         norm(record.company)==='pandora it solutions' &&
         norm(card.title)==='jr developer software engineer start up saas' &&
         norm(record.title)==='jr developer software engineer');
}
async function correctStrictTitles(page,records){
 const state=await inspectWorkCards(page);
 const targets=[];
 for(const card of state.cards){
   if(!card.company&&!card.title)continue; // Keep one blank Add Another entry for resumption.
   const matches=records.map((r,i)=>({r,i})).filter(x=>identityMatch(card,x.r));
   if(matches.length!==1)
     fail('Cannot safely correct role title; ambiguous company/title identity. '+
       JSON.stringify({visible:{company:card.company,title:card.title},
         visibleCardIndex:card.index,matchingRecords:matches.map(x=>x.i),
         cvCompanies:records.map(r=>r.company)}));
   const desired=strictTitleFor(matches[0].r);
   if(desired && norm(card.title)!==norm(desired))targets.push({index:card.index,desired,company:card.company});
 }
 for(const target of targets){
   const fresh=await inspectWorkCards(page);
   const card=fresh.cards.find(x=>x.index===target.index);
   if(!card||card.company!==target.company)
     fail('Strict-title target changed before correction; no field edited.');
   // Identify the Job Title input through its native label, not input position.
   const tagged=await page.evaluate(index=>{
     const root=document.querySelector('[data-jobagent-work-card="'+index+'"]');
     if(!root)return 0;
     const fields=[...root.querySelectorAll('input')].filter(e=>
       !!e.getClientRects().length && [...(e.labels||[])]
         .some(l=>/^job title\s*\*?$/i.test(l.innerText.trim())));
     if(fields.length===1)fields[0].setAttribute('data-jobagent-strict-title','1');
     return fields.length;
   },target.index);
   if(tagged!==1)fail('Could not uniquely identify Job Title input for '+target.company);
   const input=page.locator('[data-jobagent-strict-title="1"]');
   if(await input.count()!==1)fail('Strict title input ambiguous.');
   await input.fill(target.desired,{timeout:5000});
   await input.blur();
   // React may replace the input on blur, invalidating a temporary DOM marker.
   // Reacquire through the same uniquely identified Work Experience card.
   const verified=await inspectWorkCards(page);
   const retained=verified.cards.find(x=>x.index===target.index && x.company===target.company);
   if(!retained || norm(retained.title)!==norm(target.desired))
     fail('Strict job title correction did not persist for '+target.company);
   console.log('STRICT TITLE VERIFIED:',target.company,'=>',target.desired);
 }
}
function cardRecordIndex(card,records){
 if(!card.title&&!card.company)return null;
 if(!card.title||!card.company)
   fail('An existing Work Experience entry has only one identity field; review rather than overwrite.');
 const hits=records.map((r,i)=>({r,i})).filter(x=>identityMatch(card,x.r));
 if(hits.length!==1){
   // Never infer identity by list position. Report the actual visible identity,
   // plus close company/title candidates, so Workday normalization can be fixed.
   const candidateCompanies=records.filter(r=>norm(r.company)===norm(card.company))
     .map(r=>({company:r.company,title:r.title}));
   fail('An existing Work Experience entry cannot be uniquely matched to audited CV; no new job added. '+
     JSON.stringify({visible:{company:card.company,title:card.title},
       matchingCompanyCandidates:candidateCompanies,visibleCardIndex:card.index}));
 }
 return hits[0].i;
}
function cardComplete(card,record){
 if(!record.dates||!card.roleDescriptionFilled)return false;
 if(card.current!==record.dates.current)return false;
 if(!matches('Month',card.months[0],record.dates.start)||
    !matches('Year',card.years[0],record.dates.start))return false;
 if(!record.dates.current){
   if(!matches('Month',card.months[1],record.dates.end)||
      !matches('Year',card.years[1],record.dates.end))return false;
 }
 return true;
}
function analyzeCards(cards,records){
 if(!cards.length)fail('No open Work Experience entry could be safely identified.');
 const matchesByIndex=[],blanks=[];
 for(const c of cards){
   const index=cardRecordIndex(c,records);
   if(index===null){blanks.push(c);continue;}
   if(matchesByIndex.some(x=>x.index===index))
     fail('Two open Work Experience entries match the same CV record; duplicate risk.');
   matchesByIndex.push({index,card:c});
 }
 if(blanks.length>1)fail('Multiple blank work forms; no safe target.');
 const sorted=matchesByIndex.sort((a,b)=>a.index-b.index);
 const latest=sorted.at(-1)||null;
 if(!latest)fail('No existing CV-matched Work Experience entry. Refusing to guess next job.');
 const incomplete=sorted.find(x=>!cardComplete(x.card,records[x.index]));
 if(incomplete){
   if(blanks.length)fail('Incomplete matched work entry and a blank entry are both open; review required.');
   // Resume the SAME incomplete audited record. Do not add a new card
   // while ANY visible existing entry is incomplete.
   return {allDone:false,nextIndex:incomplete.index,lastIndex:latest.index,
     resume:true,target:incomplete.card,blank:null};
 }
 // Older entries may be collapsed, so do NOT require every earlier job to
 // be visible. Still never guess a future role out of sequence.
 const nextIndex=latest.index+1;
 if(nextIndex>=records.length)return {allDone:true,lastIndex:latest.index,blank:blanks[0]||null};
 if(blanks.length===1 && !blanks[0])fail('Unexpected blank-entry state.');
 return {allDone:false,nextIndex,lastIndex:latest.index,
   blank:blanks[0]||null};
}
async function locateAddAnother(page){
 return page.evaluate(()=>{
  const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const text=e=>String(e.innerText||e.getAttribute('aria-label')||'').replace(/\s+/g,' ').trim();
  const btn=[...document.querySelectorAll('button,[role="button"]')]
    .filter(vis).filter(e=>/^add another$/i.test(text(e)));
  // Multiple sections may each expose an Add Another; scope by heading.
  if(!btn.length)return {ready:false,reason:'No Add Another buttons visible'};
  const headings=[...document.querySelectorAll(
    'h1,h2,h3,h4,h5,h6,[role="heading"],legend,span,strong,p,[data-automation-id*="sectionTitle"]'
  )].filter(vis)
    .filter(e=>/^(work experience|education|certifications|languages|skills|resume\/cv|websites)$/i.test(text(e)))
    .filter(e=>![...e.children].some(ch=>text(ch)===text(e)));
  const tagged=btn.map(button=>{
    const preceding=headings.filter(h=>!!(h.compareDocumentPosition(button)&Node.DOCUMENT_POSITION_FOLLOWING));
    const nearby=preceding.at(-1);
    return {button,section:nearby?text(nearby):'(none)'};
  });
  const work=tagged.filter(x=>/^work experience$/i.test(x.section));
  document.querySelectorAll('[data-jobagent-work-add-another]').forEach(e=>
    e.removeAttribute('data-jobagent-work-add-another'));
  if(work.length!==1)
    return {ready:false,reason:'Work Experience Add Another is not unique',
      totalButtons:btn.length,workButtons:work.length,
      sections:tagged.map(x=>x.section)};
  work[0].button.setAttribute('data-jobagent-work-add-another','1');
  return {ready:true,section:'Work Experience',otherButtons:btn.length-1};
 });
}
async function tagBlank(page,index){
 return page.evaluate(index=>{
   const roots=[...document.querySelectorAll('[data-jobagent-work-card]')];
   for(const root of roots)root.removeAttribute('data-jobagent-work-entry-target');
   const root=document.querySelector('[data-jobagent-work-card="'+index+'"]');
   if(!root)return false;
   root.setAttribute('data-jobagent-work-entry-target','1');
   return true;
 },index);
}
async function addNextWork(page,deps){
 await deps.checkStage(page,deps);
 const records=recordList();
 await correctStrictTitles(page,records);
 const before=await inspectWorkCards(page);
 let plan;
 if(!before.cards.length){
   if(before.inputCount)
     fail('Job Title inputs exist, but no distinct Work Experience card could be identified. No Add was clicked.');
   // A refresh may collapse saved history OR discard unsaved input. Only
   // reopen the first form if the Work Experience section explicitly appears
   // empty; never infer emptiness merely from the absence of inputs.
   await openEmptyWorkSection(page,records,deps.checkStage,deps);
   let blank=null;
   for(let attempt=0;attempt<8;attempt++){
     await page.waitForTimeout(250);
     const opened=await inspectWorkCards(page);
     if(opened.cards.length===1 && !opened.cards[0].title && !opened.cards[0].company){
       blank=opened.cards[0];break;
     }
     if(opened.cards.length>1)
       fail('Work Experience section reopened with multiple entries; stopped to prevent duplicate records.');
   }
   if(!blank)fail('Empty Work Experience section opened, but a unique blank job form did not appear. No duplicate Add clicked.');
   plan={allDone:false,nextIndex:0,lastIndex:-1,blank,recoveredAfterRefresh:true};
 }else{
   plan=analyzeCards(before.cards,records);
 }
 if(plan.allDone){
   console.log('LAST AUDITED WORK RECORD IS ALREADY FILLED. Review all Workday entries.');
   return {done:true,allDone:true,lastIndex:plan.lastIndex,count:records.length};
 }
 console.log(plan.recoveredAfterRefresh?'RESTORING FIRST AUDITED WORK RECORD:':
   plan.resume?'RESUMING AUDITED WORK RECORD:':'NEXT AUDITED WORK RECORD:',
   plan.nextIndex+1,'of',records.length,
   '|',records[plan.nextIndex].company,'|',records[plan.nextIndex].title);
 let target=plan.blank||plan.target||null;
 if(!target){
   const add=await locateAddAnother(page);
   if(!add.ready)fail('Work Experience Add Another not safely identified: '+JSON.stringify(add));
   const button=page.locator('[data-jobagent-work-add-another="1"]');
   if(await button.count()!==1||!await button.isVisible()||!await button.isEnabled())
     fail('Add Another control is unavailable; did not click.');
   console.log('CLICKING WORK EXPERIENCE ADD ANOTHER (not Save or Submit)...');
   await button.click({timeout:6000});
   // Some Workday variants collapse previous work cards; others display all.
   for(let k=0;k<8;k++){
     await page.waitForTimeout(300);
     const after=await inspectWorkCards(page);
     const empty=after.cards.filter(c=>!c.title&&!c.company);
     if(empty.length===1){target=empty[0];break;}
     if(empty.length>1)fail('Multiple blank entries appeared after Add Another; stopped.');
   }
   if(!target)fail('Add Another clicked but a unique empty work form did not appear. Do not click twice.');
 }
 // Re-enumerate once more immediately before tagging the blank. The index
 // is DOM-local and may have changed following React re-renders.
 const fresh=await inspectWorkCards(page);
 const candidates=plan.resume?
   fresh.cards.filter(c=>cardRecordIndex(c,records)===plan.nextIndex):
   fresh.cards.filter(c=>!c.title&&!c.company);
 if(candidates.length!==1)
   fail('Target Work Experience entry changed or became ambiguous; no candidate fields touched.');
 if(!await tagBlank(page,candidates[0].index))
   fail('Target Work Experience entry could not be scoped.');
 const result=await fillOpenWork(page,deps,['--work-index='+plan.nextIndex,'--scoped']);
 if(result.partial){
   console.log('WORK ENTRY PARTIAL: '+(plan.nextIndex+1)+' of '+records.length);
   console.log('Do not Add Another until this entry is complete.');
   return {done:false,partial:true,recordIndex:plan.nextIndex,result};
 }
 console.log('WORK ENTRY ADDED AND VERIFIED:',plan.nextIndex+1,'of',records.length);
 console.log('No Save and Continue or Submit action occurred.');
 return {done:true,recordIndex:plan.nextIndex,count:records.length};
}
async function addAllRemainingWork(page,deps){
 const records=recordList();
 let done=0;
 for(let i=0;i<records.length;i++){
   const result=await addNextWork(page,deps);
   if(result.partial){
     console.log('BATCH PAUSED: Incomplete job entry '+(result.recordIndex+1)+
       '. Rerun this command to resume the same entry, not create a duplicate.');
     return {done:false,added:done,partial:result.recordIndex};
   }
   if(result.allDone){
     console.log('LAST CV RECORD ALREADY VISIBLE. Review Workday history before Save and Continue.');
     return {done:true,added:done};
   }
   done++;
   if(result.recordIndex===records.length-1){
     console.log('LAST AUDITED CV WORK ENTRY VERIFIED. Review all entries before continuing.');
     return {done:true,added:done};
   }
 }
 return {done:false,added:done,reason:'Safeguard iteration limit reached'};
}
module.exports={inspectWorkCards,cardRecordIndex,cardComplete,analyzeCards,locateAddAnother,tagBlank,addNextWork,addAllRemainingWork};
