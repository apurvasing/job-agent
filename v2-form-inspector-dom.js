'use strict';

// Kept separate from the Playwright workflow so LinkedIn DOM variants can be
// covered with small browser fixtures. This function is also serialized into
// the inspected page by Playwright.
function inspectEasyApplyDialog(document){
 const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';
 const tidy=s=>String(s||'').replace(/\s+/g,' ').trim();
 const redact=s=>tidy(s)
  .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'[REDACTED EMAIL]')
  .replace(/(?<![\w/])\+?\d[\d\s().-]{6,}\d(?![\w/])/g,'[REDACTED PHONE]');
 const clip=(s,n)=>redact(s).slice(0,n);
 const visibleControls=scope=>[...scope.querySelectorAll('input,select,textarea')].filter(visible);
 const attributes=e=>Object.fromEntries([...e.attributes].filter(a=>a.name.startsWith('aria-')).map(a=>[a.name,redact(a.value)]));
 const className=e=>typeof e.className==='string'?e.className:(e.getAttribute('class')||'');
 const describeElement=e=>({tag:e.tagName.toLowerCase(),className:className(e),role:e.getAttribute('role'),aria:attributes(e),text:clip(e.innerText,180)});
 const diagnose=dialog=>{
  const controls=visibleControls(dialog);
  const childNodes=[...dialog.children];
  const semanticallyRelevant=[...dialog.querySelectorAll('[role],[aria-label],[aria-labelledby],[aria-describedby],[aria-busy],[class*="easy-apply"],form,section,main')]
   .filter(e=>e!==dialog&&visible(e));
  const children=[...new Set([...childNodes,...semanticallyRelevant])].slice(0,30).map(describeElement);
  const loadingNodes=[...dialog.querySelectorAll('[aria-busy="true"],[role="progressbar"],[class*="loading" i],[class*="spinner" i]')].filter(visible);
  const loadingText=/\bloading\b|please wait/i.test(dialog.innerText||'');
  const containers=[...dialog.querySelectorAll('form,[class*="easy-apply"],[data-test-modal],[role="main"],main,section')]
   .filter(e=>visible(e)&&(visibleControls(e).length>0||e.matches('form,[class*="easy-apply"],[data-test-modal]')))
   .slice(0,15).map(e=>({...describeElement(e),visibleControlCounts:{
    inputs:visibleControls(e).filter(x=>x.tagName==='INPUT').length,
    selects:visibleControls(e).filter(x=>x.tagName==='SELECT').length,
    textareas:visibleControls(e).filter(x=>x.tagName==='TEXTAREA').length
   }}));
  return {
   className:className(dialog),role:dialog.getAttribute('role'),tag:dialog.tagName.toLowerCase(),
   heading:clip(dialog.querySelector('h1,h2,h3,[role="heading"]')?.innerText||dialog.getAttribute('aria-label'),200),
   visibleText:clip(dialog.innerText,1000),
   visibleControlCounts:{inputs:controls.filter(e=>e.tagName==='INPUT').length,selects:controls.filter(e=>e.tagName==='SELECT').length,textareas:controls.filter(e=>e.tagName==='TEXTAREA').length},
   visibleButtonLabels:[...dialog.querySelectorAll('button')].filter(visible).map(b=>clip(b.getAttribute('aria-label')||b.innerText,100)).filter(Boolean),
   relevantChildren:children,
   loadingState:{detected:loadingNodes.length>0||loadingText,nodes:loadingNodes.slice(0,10).map(describeElement),textDetected:loadingText},
   nestedApplicationContainer:{detected:containers.length>0,candidates:containers}
  };
 };
 const dialogs=[...document.querySelectorAll('[role="dialog"],dialog[open],.jobs-easy-apply-modal')].filter(visible);
 const candidates=dialogs.map(dialog=>{
  const heading=tidy(dialog.querySelector('h1,h2,h3,[role="heading"]')?.innerText||dialog.getAttribute('aria-label'));
  const controls=visibleControls(dialog).filter(e=>e.type!=='hidden');
  const progress=(tidy(dialog.innerText).match(/\b(?:page\s*)?(\d+)\s*(?:\/|of)\s*(\d+)\s*(?:pages?)?\b/i)||[]);
  const hasApplyHeading=/^apply\s+to\b/i.test(heading);
  const hasApplyClass=dialog.matches?.('.jobs-easy-apply-modal');
  const hasApplicationStructure=controls.length>0||progress.length>0||/contact info|resume|screening questions/i.test(dialog.innerText||'');
  return {dialog,heading,controls,progress,verified:(hasApplyHeading||hasApplyClass)&&hasApplicationStructure};
 });
 const matches=candidates.filter(x=>x.verified);
 if(matches.length!==1){
  return {verified:false,dialogs:dialogs.length,matches:matches.length,titles:candidates.map(x=>x.heading||clip(x.dialog.innerText,120)),diagnostics:candidates.map(x=>diagnose(x.dialog))};
 }
 const {dialog:root,heading,controls,progress}=matches[0];
 const fields=controls.map((e,index)=>{
  const container=e.closest('.fb-dash-form-element,.artdeco-text-input--container,.jobs-easy-apply-form-section__group,.jobs-easy-apply-form-section__container,[data-test-form-element]')||e.parentElement;
  const nearbyLabel=container?.querySelector('label');
  const labelledBy=tidy((e.getAttribute('aria-labelledby')||'').split(/\s+/)
    .map(id=>document.getElementById(id)?.innerText||'').filter(Boolean).join(' '));
  const labelText=tidy([...(e.labels||[])].map(x=>x.innerText).join(' '));
  const legend=tidy(e.closest('fieldset')?.querySelector('legend')?.innerText);
  const label=labelText||labelledBy||tidy(e.getAttribute('aria-label'))||
    tidy(nearbyLabel?.innerText)||legend||tidy(e.getAttribute('placeholder'));
  const required=e.required||e.getAttribute('aria-required')==='true'||
    container?.getAttribute('aria-required')==='true'||
    !!(nearbyLabel?.innerText||label).match(/\*/);
  const sectionRoot=container?.closest('.jobs-easy-apply-form-section__container,section,[role="group"]');
  const section=tidy(sectionRoot?.getAttribute('aria-label')||
    sectionRoot?.querySelector('h2,h3,h4,[role="heading"]')?.innerText);
  return {index,label:label.slice(0,120),type:e.type||e.tagName.toLowerCase(),required,
    section:section.slice(0,100),hasValue:String(e.value||'').length>0};
 });
 const buttons=[...root.querySelectorAll('button')].filter(visible).map(b=>tidy(b.getAttribute('aria-label')||b.innerText)).filter(Boolean);
 return {verified:true,heading,fields,buttons,progress:progress.length?`${progress[1]} of ${progress[2]}`:null};
}
module.exports={inspectEasyApplyDialog};
