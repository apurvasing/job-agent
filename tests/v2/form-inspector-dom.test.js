'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {inspectEasyApplyDialog}=require('../../v2-form-inspector-dom');

test('detects LinkedIn apply dialog despite notification sibling and extracts contact fields/progress',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent(`<!doctype html><dialog open><div><header><h2>Apply to Modlix</h2></header><main><div>1/5 pages</div><section><h3>Contact info</h3>
   <div><label for="email">Email address*</label><select id="email" required><option value="apurva@example.com" selected>apurva@example.com</option></select></div>
   <div><label for="country">Phone country code*</label><select id="country" required><option value="in" selected>India (+91)</option></select></div>
   <div><label for="phone">Mobile phone number*</label><input id="phone" type="tel" required value=""></div>
   </section><button>Next</button></main></div><section>0 notifications</section></dialog>`);
  const result=await page.evaluate(source=>eval(`(${source})(document)`),inspectEasyApplyDialog.toString());
  assert.equal(result.verified,true);
  assert.equal(result.heading,'Apply to Modlix');
  assert.equal(result.progress,'1 of 5');
  assert.deepEqual(result.fields.map(f=>[f.label,f.type,f.required,f.hasValue]),[
   ['Email address*','select-one',true,true],['Phone country code*','select-one',true,true],['Mobile phone number*','tel',true,false]
  ]);
  assert.ok(result.buttons.includes('Next'));
 }finally{await browser.close();}
});

test('does not treat a messaging dialog as an application form',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent('<div role="dialog"><h2>Message to Modlix</h2><textarea aria-label="Write a message"></textarea><button>Send</button></div>');
  const result=await page.evaluate(source=>eval(`(${source})(document)`),inspectEasyApplyDialog.toString());
  assert.equal(result.verified,false);
  assert.equal(result.matches,0);
 }finally{await browser.close();}
});

test('title-only LinkedIn dialog stays unverified and returns redacted DOM diagnostics',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent(`<dialog open class="linkedin-modal-shell"><div class="modal-heading"><h2>Apply to Modlix</h2></div>
   <div class="loading-content" aria-busy="true" aria-description="candidate@example.com +1 (415) 555-0123"></div><svg role="progressbar" class="linkedin-spinner"><circle></circle></svg>
   <span class="private-fixture-text">candidate@example.com +1 (415) 555-0123</span>
   <button aria-label="Dismiss">×</button><section>0 notifications</section></dialog>`);
  const result=await page.evaluate(source=>eval(`(${source})(document)`),inspectEasyApplyDialog.toString());
  assert.equal(result.verified,false,'a heading without application structure must not verify');
  assert.equal(result.matches,0);
  const [diagnostic]=result.diagnostics;
  assert.equal(diagnostic.className,'linkedin-modal-shell');
  assert.equal(diagnostic.tag,'dialog');
  assert.equal(diagnostic.heading,'Apply to Modlix');
  assert.equal(diagnostic.visibleControlCounts.inputs,0);
  assert.equal(diagnostic.visibleControlCounts.selects,0);
  assert.equal(diagnostic.visibleControlCounts.textareas,0);
  assert.deepEqual(diagnostic.visibleButtonLabels,['Dismiss']);
  assert.equal(diagnostic.loadingState.detected,true);
  assert.equal(diagnostic.nestedApplicationContainer.detected,false);
  assert.match(diagnostic.visibleText,/\[REDACTED EMAIL\]/);
  assert.match(diagnostic.visibleText,/\[REDACTED PHONE\]/);
  assert.doesNotMatch(diagnostic.visibleText,/candidate@example\.com|415/);
  assert.ok(diagnostic.relevantChildren.some(child=>child.className==='loading-content'&&child.aria['aria-busy']==='true'));
  const loadingChild=diagnostic.relevantChildren.find(child=>child.className==='loading-content');
  assert.match(loadingChild.aria['aria-description'],/\[REDACTED EMAIL\].*\[REDACTED PHONE\]/);
 }finally{await browser.close();}
});

test('recognizes a role dialog with nested Easy Apply form structure',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent(`<div role="dialog" aria-label="Application dialog"><h2>Apply to Modlix</h2><div>Page 2 of 5</div>
   <section class="jobs-easy-apply-form-section__container" aria-label="Contact info"><label for="mail">Email address*</label><input id="mail" type="email" required value="person@example.com"></section>
   <button>Next</button></div>`);
  const result=await page.evaluate(source=>eval(`(${source})(document)`),inspectEasyApplyDialog.toString());
  assert.equal(result.verified,true);
  assert.equal(result.fields.length,1);
  assert.equal(result.fields[0].label,'Email address*');
  assert.equal(result.progress,'2 of 5');
 }finally{await browser.close();}
});

test('resolves nested application fields through aria-labelledby and fieldset legend',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent(`<div role="dialog"><h2>Apply to Modlix</h2>
   <div class="jobs-easy-apply-form-section__container">
    <h3>Screening questions</h3>
    <div data-test-form-element>
     <span id="work-auth-label">Are you authorised to work in India?*</span>
     <input type="text" aria-labelledby="work-auth-label" aria-required="true">
    </div>
    <fieldset><legend>Preferred location*</legend><input type="text" required></fieldset>
   </div><button>Next</button></div>`);
  const result=await page.evaluate(source=>eval(`(${source})(document)`),inspectEasyApplyDialog.toString());
  assert.equal(result.verified,true);
  assert.equal(result.fields[0].label,'Are you authorised to work in India?*');
  assert.equal(result.fields[0].required,true);
  assert.equal(result.fields[0].section,'Screening questions');
  assert.equal(result.fields[1].label,'Preferred location*');
  assert.equal(result.fields[1].required,true);
 }finally{await browser.close();}
});
