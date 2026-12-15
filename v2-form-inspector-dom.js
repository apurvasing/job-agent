'use strict';

// Kept separate from the Playwright workflow so LinkedIn DOM variants can be
// covered with small browser fixtures. This function is also serialized into
// the inspected page by Playwright.
function inspectEasyApplyDialog(document){
 const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';
 const tidy=s=>String(s||'').replace(/\s+/g,' ').trim();
 const dialogs=[...document.querySelectorAll('[role="dialog"],dialog[open],.jobs-easy-apply-modal')].filter(visible);
 const candidates=dialogs.map(dialog=>{
  const heading=tidy(dialog.querySelector('h1,h2,h3,[role="heading"]')?.innerText||dialog.getAttribute('aria-label'));
  const controls=[...dialog.querySelectorAll('input,select,textarea')].filter(visible).filter(e=>e.type!=='hidden');
  const progress=(tidy(dialog.innerText).match(/\b(\d+)\s*\/\s*(\d+)\s*pages?\b/i)||[]);
  const hasApplyHeading=/^apply\s+to\b/i.test(heading);
  const hasApplyClass=dialog.matches?.('.jobs-easy-apply-modal');
  const hasApplicationStructure=controls.length>0||progress.length>0||/contact info|resume|screening questions/i.test(dialog.innerText||'');
  return {dialog,heading,controls,progress,verified:(hasApplyHeading||hasApplyClass)&&hasApplicationStructure};
 });
 const matches=candidates.filter(x=>x.verified);
 if(matches.length!==1){
  return {verified:false,dialogs:dialogs.length,matches:matches.length,titles:candidates.map(x=>x.heading||tidy(x.dialog.innerText).slice(0,120))};
 }
 const {dialog:root,heading,controls,progress}=matches[0];
 const fields=controls.map((e,index)=>{
  const labelText=tidy([...(e.labels||[])].map(x=>x.innerText).join(' '));
  const container=e.closest('.fb-dash-form-element,.artdeco-text-input--container,.jobs-easy-apply-form-section__group')||e.parentElement;
  const nearbyLabel=container?.querySelector('label');
  const label=labelText||tidy(e.getAttribute('aria-label'))||tidy(nearbyLabel?.innerText)||tidy(e.getAttribute('placeholder'));
  const required=e.required||e.getAttribute('aria-required')==='true'||!!(nearbyLabel?.innerText||label).match(/\*/);
  return {index,label:label.slice(0,120),type:e.type||e.tagName.toLowerCase(),required,hasValue:String(e.value||'').length>0};
 });
 const buttons=[...root.querySelectorAll('button')].filter(visible).map(b=>tidy(b.innerText||b.getAttribute('aria-label'))).filter(Boolean);
 return {verified:true,heading,fields,buttons,progress:progress.length?`${progress[1]} of ${progress[2]}`:null};
}
module.exports={inspectEasyApplyDialog};
