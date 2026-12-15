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
