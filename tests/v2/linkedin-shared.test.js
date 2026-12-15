'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const shared=require('../../linkedin-easy-apply-shared');
const sharedSource=fs.readFileSync(path.join(__dirname,'../../linkedin-easy-apply-shared.js'),'utf8');
const inspector=require('../../v2-form-inspector-dom');
const v1=fs.readFileSync(path.join(__dirname,'../../linkedin-easy-apply.js'),'utf8');
const worker=fs.readFileSync(path.join(__dirname,'../../v2-easy-apply-worker.js'),'utf8');

test('V1 keeps its original modal retry and field extraction profile through shared functions',async()=>{
 assert.match(v1,/linkedinUI\.modal\(page,\{attempts:4,intervalMs:650/);
 assert.match(v1,/verification:'v1',includeValues:true,includeSections:false/);
 assert.match(v1,/linkedinUI\.stepSignature\(page,\{attempts:4,intervalMs:650/);
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent('<div><label for="name">Name</label><input id="name" value="Ada" required><input type="hidden" value="secret"></div>');
  const result=await shared.fields(page.locator('div'),{verification:'v1',includeValues:true,includeSections:false,mark:true});
  assert.deepEqual(result,[{i:0,label:'Name',type:'text',required:true,value:'Ada'}]);
  assert.equal(await shared.fieldLocator(page.locator('div'),0).count(),1);
 }finally{await browser.close();}
});

test('V2 and the read-only form inspector use the same DOM scanner and interaction helpers',()=>{
 assert.equal(inspector.inspectEasyApplyDialog,shared.inspectLinkedInModalDocument);
 assert.match(worker,/linkedinUI\.scanModal\(page,\{verification:'worker'\}\)/);
 assert.match(worker,/linkedinUI\.fields\(root,\{verification:'v2'/);
 for(const helper of ['readSelectState','selectUniqueOption','selectionSatisfied','fillVerifiedTextField',
  'uploadResumeAndVerify','intermediateAction','humanHandoff'])assert.equal(typeof shared[helper],'function',helper);
 assert.match(sharedSource,/name:\/\^\(Next\|Continue\|Review\)\$\/i/);
 assert.doesNotMatch(sharedSource,/name:\/\^\(Next\|Continue\|Review\|Submit application\)/);
});

test('shared scanner retains the observed nested LinkedIn form variant and rejects title-only shells',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent(`<dialog open class="jobs-easy-apply-modal"><div class="jobs-easy-apply-content">
   <h2>Apply to Modlix</h2><div>Page 1 of 5</div><form><section class="jobs-easy-apply-form-section__container">
   <h3>Contact info</h3><label for="email">Email address*</label><input id="email" type="email" required value="person@example.com">
   <label for="tel">Mobile phone number*</label><input id="tel" type="tel" required></section><button>Next</button></form>
   </div></dialog>`);
  const result=await page.evaluate(source=>eval(`(${source})(document)`),inspector.inspectEasyApplyDialog.toString());
  assert.equal(result.verified,true);
  assert.equal(result.heading,'Apply to Modlix');
  assert.equal(result.progress,'1 of 5');
  assert.deepEqual(result.fields.map(f=>[f.label,f.required,f.hasValue]),[['Email address*',true,true],['Mobile phone number*',true,false]]);
  assert.equal(JSON.stringify(result).includes('person@example.com'),false,'inspector must not expose field values');
  await page.setContent('<dialog open><h2>Apply to Modlix</h2><button>Dismiss</button></dialog>');
  const shell=await page.evaluate(source=>eval(`(${source})(document)`),inspector.inspectEasyApplyDialog.toString());
  assert.equal(shell.verified,false,'the title alone never verifies a form');
 }finally{await browser.close();}
});
