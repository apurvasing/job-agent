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
  'resumeUploadStep','uploadResumeAndVerify','intermediateAction','humanHandoff'])assert.equal(typeof shared[helper],'function',helper);
 assert.match(sharedSource,/name:\/\^\(Next\|Continue\|Review\)\$\/i/);
 assert.doesNotMatch(sharedSource,/name:\/\^\(Next\|Continue\|Review\|Submit application\)/);
});

test('resume upload detection requires the upload prompt and an actual upload control',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent('<section id="review"><h2>Review your application</h2><h3>Resume</h3><span>Apurva_Singh_CV.pdf</span></section>');
  assert.deepEqual(await shared.resumeUploadStep(page.locator('#review')),
   {active:false,prompt:false,fileInputs:0,uploadButtons:0});
  await page.setContent('<section id="resume"><h2>Select or upload a resume</h2><input type="file"></section>');
  assert.deepEqual(await shared.resumeUploadStep(page.locator('#resume')),
   {active:true,prompt:true,fileInputs:1,uploadButtons:0});
 }finally{await browser.close();}
});

test('V2 upload verification waits for asynchronous LinkedIn completion while V1 keeps its legacy path',async()=>{
 const root=fs.mkdtempSync(require('node:os').tmpdir()+'/v2-upload-race-');
 const pdf=path.join(root,'Apurva_Singh_CV.pdf');fs.writeFileSync(pdf,'%PDF fixture');
 const size=fs.statSync(pdf).size,browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent(`<section id="resume" class="resume-upload"><h2>Select or upload a resume</h2>
   <input type="file"><div id="status"></div><span id="filename"></span></section>`);
  await page.locator('#resume input').evaluate(input=>input.addEventListener('change',()=>{
   const name=input.files[0].name,container=input.closest('.resume-upload');
   const status=container.querySelector('#status');status.setAttribute('role','progressbar');
   status.textContent='Uploading resume';container.querySelector('#filename').textContent=name;
   setTimeout(()=>{status.removeAttribute('role');status.textContent='Resume uploaded'},850);
  }));
  const start=Date.now();
  const proof=await shared.uploadResumeAndVerify(page,page.locator('#resume'),pdf,size,
   {waitForCompletion:true,timeoutMs:5000,pollIntervalMs:100,stableForMs:350});
  assert.equal(proof.status,'verified');
  assert.ok(Date.now()-start>=1100,'verification must wait for LinkedIn upload completion and a stable confirmation');
  assert.match(v1,/uploadResumeAndVerify\(page,r,prepared\.pdf,expectedResumeSize\)/,
   'V1 keeps using the original no-options behavior');
  assert.match(worker,/uploadResumeAndVerify\(page,r,prepared\.pdf,expectedResumeSize,\s*\{waitForCompletion:true/,
   'only V2 opts into asynchronous completion polling');
 }finally{await browser.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('V2 upload verification fails closed when LinkedIn keeps reporting an active upload',async()=>{
 const root=fs.mkdtempSync(require('node:os').tmpdir()+'/v2-upload-pending-');
 const pdf=path.join(root,'Apurva_Singh_CV.pdf');fs.writeFileSync(pdf,'%PDF fixture');
 const size=fs.statSync(pdf).size,browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent('<section id="resume" class="resume-upload"><h2>Select or upload a resume</h2><input type="file"><div role="progressbar">Uploading resume</div><span>Apurva_Singh_CV.pdf</span></section>');
  const proof=await shared.uploadResumeAndVerify(page,page.locator('#resume'),pdf,size,
   {waitForCompletion:true,timeoutMs:1000,pollIntervalMs:100,stableForMs:250});
  assert.equal(proof.status,'unverified');
  assert.match(proof.reason,/remained in progress/);
 }finally{await browser.close();fs.rmSync(root,{recursive:true,force:true});}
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
