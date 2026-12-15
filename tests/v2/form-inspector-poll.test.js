'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {inspectEasyApplyDialog}=require('../../v2-form-inspector-dom');
const {pollForApplicationForm}=require('../../v2-form-inspector');

const readForm=page=>page.evaluate(source=>eval(`(${source})(document)`),inspectEasyApplyDialog.toString());

test('bounded polling preserves a persistent LinkedIn loading shell as unverified',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent('<dialog open><h2>Apply to Modlix</h2><svg role="progressbar"></svg><button aria-label="Dismiss"></button></dialog>');
  const result=await pollForApplicationForm(()=>readForm(page),{timeoutMs:80,intervalMs:20});
  assert.equal(result.status,'timeout');
  assert.equal(result.form.verified,false);
  assert.match(result.reason,/remained in a loading state/);
  assert.ok(result.polling.polls>1);
  assert.ok(result.polling.snapshots.length>1);
  assert.ok(result.polling.snapshots.every(s=>!s.verified&&s.loading));
 }finally{await browser.close();}
});

test('bounded polling succeeds when application fields render after a delay',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent('<dialog open><h2>Apply to Modlix</h2><svg role="progressbar"></svg></dialog>');
  await page.evaluate(()=>setTimeout(()=>{
   const dialog=document.querySelector('dialog');
   dialog.innerHTML='<h2>Apply to Modlix</h2><div>1/5 pages</div><section><h3>Contact info</h3><label for="email">Email address*</label><input id="email" type="email" required value="candidate@example.com"></section><button>Next</button>';
  },90));
  const result=await pollForApplicationForm(()=>readForm(page),{timeoutMs:1000,intervalMs:25});
  assert.equal(result.status,'ready');
  assert.equal(result.form.verified,true);
  assert.ok(result.polling.polls>1);
  assert.ok(result.polling.snapshots.some(s=>s.loading));
  const rendered=result.polling.snapshots.at(-1);
  assert.equal(rendered.heading,'Apply to Modlix');
  assert.equal(rendered.fieldCount,1);
  assert.equal(rendered.visibleControlCounts.inputs,1);
  assert.equal(rendered.progress,'1 of 5');
 }finally{await browser.close();}
});

test('polling timeout returns a clear diagnostic for a non-loading unsupported dialog',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent('<div role="dialog"><h2>Apply to Modlix</h2><p>0 notifications</p><button aria-label="Dismiss"></button></div>');
  const result=await pollForApplicationForm(()=>readForm(page),{timeoutMs:50,intervalMs:10});
  assert.equal(result.status,'timeout');
  assert.equal(result.form.verified,false);
  assert.match(result.reason,/did not render a uniquely verified application form/);
  assert.ok(result.polling.polls>1);
  assert.ok(result.polling.snapshots.at(-1).visibleText.includes('0 notifications'));
 }finally{await browser.close();}
});
