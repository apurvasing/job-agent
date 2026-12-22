'use strict';
// Read-only My Experience recovery diagnostics. A refresh can collapse saved
// work entries OR discard unsaved edits. Never conclude "empty" merely
// because no Job Title input is visible.
function assess(state){
  if(!state||!state.validSection)return {safeToOpen:false,reason:'Work Experience section not uniquely found'};
  if(state.expandedInputCount)return {safeToOpen:false,reason:'Existing work inputs must be inspected before opening another'};
  if(state.knownCvMatches.length)return {safeToOpen:false,reason:'Existing audited employer/title appears in section summary'};
  if(state.editOrDelete.length)return {safeToOpen:false,reason:'Existing work entry controls are visible'};
  if(state.addAnotherCount)return {safeToOpen:false,reason:'Work entries may exist, because Add Another is visible'};
  if(state.addCount!==1)return {safeToOpen:false,reason:'Work Experience Add button is missing or ambiguous'};
  if(state.unexpectedLines.length)return {safeToOpen:false,reason:'Unrecognized Work Experience summary text'};
  return {safeToOpen:true,reason:'Section shows only Work Experience and one Add control, with no entry summary'};
}
async function inspectWorkState(page,records=[]){
  const observed=await page.evaluate(known=>{
    const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
    const plain=s=>String(s||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
    const bodyLines=(document.body?.innerText||'').split('\n').map(plain);
    const start=bodyLines.findIndex(l=>/^work experience$/i.test(l));
    const end=start<0?-1:bodyLines.findIndex((l,i)=>i>start&&/^education$/i.test(l));
    // Headings must be in the expected order. Otherwise do not risk an Add.
    const validSection=start>=0&&end>start;
    const lines=validSection?bodyLines.slice(start,end).filter(Boolean):[];
    const sectionText=lines.join(' ').toLowerCase();
    const knownCvMatches=known.filter(x=>
      (x.company&&sectionText.includes(x.company.toLowerCase()))||
      (x.title&&sectionText.includes(x.title.toLowerCase())))
      .map(x=>x.index);
    const editOrDelete=lines.filter(x=>/\b(edit|delete|remove)\b/i.test(x)).slice(0,6);
    const unexpectedLines=lines.filter(x=>!/^(work experience|add|add work experience|no work experience added|you have not added any work experience)$/i.test(x)).slice(0,8);
    const headings=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],legend,span,strong,p')]
      .filter(visible).filter(e=>/^work experience$/i.test(plain(e.innerText)))
      .filter(e=>![...e.children].some(c=>/^work experience$/i.test(plain(c.innerText))));
    const sectionHeads=headings.filter(h=>[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],legend,span,strong,p')]
      .filter(visible).some(x=>/^education$/i.test(plain(x.innerText))&&
        !!(h.compareDocumentPosition(x)&Node.DOCUMENT_POSITION_FOLLOWING)));
    const adds=[...document.querySelectorAll('button,[role="button"]')]
      .filter(visible).filter(e=>/^add$/i.test(plain(e.innerText||e.getAttribute('aria-label')||'')));
    const followHeads=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],legend,span,strong,p')]
      .filter(visible).filter(e=>/^education$/i.test(plain(e.innerText)))
      .filter(e=>![...e.children].some(c=>/^education$/i.test(plain(c.innerText))));
    const inSection=e=>sectionHeads.some(h=>!!(h.compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING) &&
      followHeads.some(edu=>!!(e.compareDocumentPosition(edu)&Node.DOCUMENT_POSITION_FOLLOWING)));
    const sectionAdds=adds.filter(inSection);
    // Clear old marker each time. No marker can authorize a click on an
    // unrelated control if the page changed between reads.
    document.querySelectorAll('[data-jobagent-reopen-work]').forEach(e=>e.removeAttribute('data-jobagent-reopen-work'));
    if(sectionAdds.length===1)sectionAdds[0].setAttribute('data-jobagent-reopen-work','1');
    const titleLabels=[...document.querySelectorAll('input')]
      .filter(visible).filter(e=>
        ([...(e.labels||[])].some(l=>/^job title\s*\*?$/i.test(plain(l.innerText))))||
        /^job title\s*\*?$/i.test(plain(e.getAttribute('aria-label'))));
    return {validSection,sectionStartFound:start>=0,sectionEndFound:end>start,
      expandedInputCount:titleLabels.length,knownCvMatches,
      editOrDelete,unexpectedLines,addCount:sectionAdds.length,
      addAnotherCount:lines.filter(l=>/^add another$/i.test(l)).length,
      compactLines:lines.slice(0,14).map(x=>x
        .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[email]')
        .replace(/\+?\d[\d\s\-()]{8,}\d/g,'[phone]')
        .slice(0,100))};
  },records.map((r,i)=>({index:i,company:r.company,title:r.title})));
  return {...observed,assessment:assess(observed)};
}
async function openEmptyWorkSection(page,recordList,checkStage,deps){
  await checkStage(page,deps);
  const state=await inspectWorkState(page,recordList);
  console.log('WORK EXPERIENCE REFRESH STATE:',JSON.stringify(state));
  if(!state.assessment.safeToOpen)
    throw Error('Work Experience refresh recovery paused: '+state.assessment.reason+
      '. No entry created or overwritten.');
  const trigger=page.locator('[data-jobagent-reopen-work="1"]');
  if(await trigger.count()!==1||!await trigger.isVisible()||!await trigger.isEnabled())
    throw Error('Work Experience Add button changed after validation; no entry created.');
  // Allow a refreshed Workday screen to finish restoring draft data.
  // A late-appearing saved job must veto the Add click.
  await page.waitForTimeout(450);
  const fresh=await inspectWorkState(page,recordList);
  if(!fresh.assessment.safeToOpen)
    throw Error('Work Experience state changed before reopening: '+fresh.assessment.reason);
  console.log('OPENING EMPTY WORK EXPERIENCE SECTION (not Add Another)...');
  await trigger.click({timeout:5500});
  await page.waitForTimeout(350);
  return true;
}
module.exports={assess,inspectWorkState,openEmptyWorkSection};
