'use strict';
// Continue the saved Kula application; final submission is never performed.
const fs=require('fs'),path=require('path');
const {chromium}=require('playwright');
const {loadJobContext,saveJobContext,bindPortal}=require('./job-context');
const {writeReview}=require('./final-review');
const {fillUnique,fillPhone,selectExactOption,uploadUniqueResume}=require('./ats-fields');
const ID='c3c800187e0b8f0101e0';
const PREFIX='https://careers.kula.ai/wadhwani-ai/34399-';
function local(name){const p=path.join(__dirname,name);return fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):{}}
async function appTab(page){
 const target=page.getByPlaceholder('Enter first name',{exact:true});
 if(await target.isVisible().catch(()=>false))return;
 const loc=page.getByText('Application form',{exact:true});
 for(let i=0;i<await loc.count();i++){if(await loc.nth(i).isVisible().catch(()=>false)){await loc.nth(i).click({timeout:4000});break}}
 await target.waitFor({state:'visible',timeout:6000});
}
async function fill(page,placeholder,value,done,issues){
 const result=await fillUnique(page,page.getByPlaceholder(placeholder,{exact:true}),value);
 if(result.status==='VERIFIED')done.push(placeholder);else issues.push(placeholder+': '+result.status);
}
async function search(page,placeholder,value,done,issues){
 const result=await selectExactOption(page,page.getByPlaceholder(placeholder,{exact:true}),value);
 if(result.status==='SELECTED')done.push(placeholder);else issues.push(placeholder+': '+result.status);
}
function verifyResume(job,pdf){
 if(!pdf||typeof pdf!=='string')return 'No PDF path supplied';
 const full=path.resolve(__dirname,pdf);
 if(!full.startsWith(__dirname+path.sep)||!full.toLowerCase().endsWith('.pdf')||!fs.existsSync(full))return 'PDF must exist within project';
 const audit=local('cv_audit.json'),tailored=local('tailored_cv.json');
 if(audit.status!=='PASS')return 'Factual audit not PASS';
 if(String(tailored.target?.company||'').toLowerCase()!==job.company.toLowerCase()||
    String(tailored.target?.role||'').toLowerCase()!==job.title.toLowerCase())return 'Tailored CV job mismatch';
 if(fs.statSync(full).mtimeMs<fs.statSync(path.join(__dirname,'cv_audit.json')).mtimeMs)return 'PDF older than its audit';
 return full;
}
async function main(){
 const action=process.argv[2]||'--inspect';
 if(!['--inspect','--fill'].includes(action))throw Error('Usage: node kula-finish.js --inspect or --fill');
 let job=loadJobContext(ID);
 if(job.sourceJobId!=='4460007638'||job.company!=='Wadhwani AI Global'||job.title!=='AI Transformation Lead - Health')throw Error('Saved job mismatch');
 const raw=local('kula-answers.json'),profile=local('profile.json'),details=local('kula-details.json');
 const contact=profile.contact||profile.personal||{};
 // Explicit Kula answers win over profile; only direct recognized fields are reused.
 const values={...contact,...profile,...raw};
 for(const [target,keys] of Object.entries({email:['emailAddress'],phone:['phoneNumber','mobile'],linkedin:['linkedinUrl','linkedInUrl','linkedinURL']})){
  if(!values[target])for(const k of keys){if(contact[k]||profile[k]){values[target]=contact[k]||profile[k];break}}
 }
 // Resolve contact details from nested profile structures without logging values.
 function findContact(node,aliases,depth=0){
  if(!node||typeof node!=='object'||depth>4)return '';
  for(const [key,value] of Object.entries(node)){
   const canonical=key.toLowerCase().replace(/[^a-z0-9]/g,'');
   if(aliases.includes(canonical)&&typeof value==='string'&&value.trim())return value.trim();
  }
  for(const value of Object.values(node)){
   if(value&&typeof value==='object'&&!Array.isArray(value)){
    const found=findContact(value,aliases,depth+1);if(found)return found;
   }
  }
  return '';
 }
 const aliases={email:['email','emailaddress','personalemail'],phone:['phone','phonenumber','mobile','mobilenumber','contactnumber'],linkedin:['linkedin','linkedinurl','linkedinprofile','linkedinprofileurl']};
 for(const [key,names] of Object.entries(aliases)){
  if(!values[key])values[key]=findContact(profile,names)||findContact(raw,names);
 }
 const normalized={...details};
 const tailored=local('tailored_cv.json');
 // Tailored records were fact-checked against the local master CV during existing pipeline.
 if(!normalized.education && Array.isArray(tailored.education)&&local('cv_audit.json').status==='PASS'){
  normalized.education=tailored.education.map(e=>({
   institution:e.institution,
   // Kula degree is an academic level, not a program/specialization title.
   degree:/master|mba|m\\.b\\.a/i.test(String(e.degree||''))?"Master's degree or equivalent":
     /bachelor|b\\.tech|btech|b\\.e\\./i.test(String(e.degree||''))?"Bachelor's degree or equivalent":undefined,
   discipline:e.specialization||undefined,
   dates:e.dates
  }));
 }
 if(!normalized.experience && Array.isArray(tailored.experience)&&local('cv_audit.json').status==='PASS'){
  normalized.experience=tailored.experience.map(e=>({company:e.company,title:e.title,dates:e.dates}));
 }
 if(!normalized.resumePdf){
  const safe=v=>String(v).replace(/[^a-zA-Z0-9]+/g,'_').replace(/^_+|_+$/g,'');
  normalized.resumePdf=path.join('CV',safe(job.company),safe(job.title),'Apurva_Singh_CV.pdf');
 }

 const browser=await chromium.connectOverCDP('http://127.0.0.1:9222',{timeout:8000});
 try{
  const pages=browser.contexts().flatMap(c=>c.pages()).filter(p=>p.url().startsWith(PREFIX));
  if(pages.length!==1)throw Error('Expected exactly one matching Kula tab; found '+pages.length);
  const page=pages[0];
  const title=await page.title();
  if(!title.includes(job.title)||!title.includes(job.company))throw Error('Portal title/company mismatch');
  await appTab(page);
  console.log('Confirmed contact keys:', ['email','phone','linkedin'].filter(k=>values[k]).join(', ')||'none');
  console.log('Structured records supplied:',Array.isArray(normalized.education)?normalized.education.length:0,'education,',Array.isArray(normalized.experience)?normalized.experience.length:0,'experience');
  if(action==='--inspect'){console.log('No changes in inspect mode.');return}
  const done=[],issues=[];
  for(const [placeholder,key] of [['Enter email','email'],['Enter linkedin url','linkedin']])
   await fill(page,placeholder,values[key],done,issues);
  const phoneResult=await fillPhone(page,page.getByPlaceholder('Add phone number',{exact:true}),values.phone);
  if(phoneResult.status==='VERIFIED')done.push('Add phone number');
  else issues.push('Add phone number: '+phoneResult.status+(phoneResult.reason?' ('+phoneResult.reason+')':''));
  // The portal exposes one unsaved editor per section and an Add button for each.
  // Do not click Add until required dropdown choices and exact dates can be verified.
  // Otherwise, a partial record may overwrite or duplicate information on reruns.
  for(const [section,mappings] of [
    ['education',[['Search institution','institution'],['Search discipline','discipline'],['Search degree','degree']]],
    ['experience',[['Enter title','title'],['Search company','company'],['Search industry','industry']]]]){
   const rows=normalized[section];
   if(!Array.isArray(rows)||!rows.length){issues.push(section+': no audited records available');continue}
   for(const [placeholder,key] of mappings){
    const val=rows[0][key],field=page.getByPlaceholder(placeholder,{exact:true});
    if(placeholder.startsWith('Search')){
     if(!val){issues.push(section+' '+placeholder+': MISSING');continue}
     const outcome=await selectExactOption(page,field,val);
     if(outcome.status==='SELECTED')done.push(section+' '+placeholder);
     else issues.push(section+' '+placeholder+': '+outcome.status);
    }else{
     const outcome=await fillUnique(page,field,val);
     if(outcome.status==='VERIFIED')done.push(section+' '+placeholder);
     else issues.push(section+' '+placeholder+': '+outcome.status);
    }
   }
   issues.push(section+': '+rows.length+' audited record(s), but Add not clicked: dates/dropdowns need verified selection; subsequent entries pending');
  }
  const verified=verifyResume(job,normalized.resumePdf);
  if(verified.endsWith('.pdf')){
   const outcome=await uploadUniqueResume(page,verified);
   if(outcome.status==='INPUT_VERIFIED_SERVER_UNCONFIRMED'){
    done.push('Resume input='+outcome.name);
    job.upload={status:outcome.status,filename:outcome.name,bytes:outcome.size};
    issues.push('Resume: browser input verified; server acceptance unverified');
   }else issues.push('Resume: '+outcome.status);
  }else issues.push('Resume: '+verified);
  issues.push('Free-text answers: manual review required');
  const prior=(job.validation?.filled||[]).filter(v=>typeof v==='string');
  job=bindPortal(job,page.url());
  job.validation={status:'PENDING',filled:[...new Set([...prior,...done])]};
  job.unresolved=issues;
  saveJobContext(job);
  console.log('Newly verified:',done.join(' | ')||'none');
  console.log('Remaining:',issues.join(' | '));
  writeReview(ID);
  console.log('Stopped before submission.');
 }finally{await browser.close().catch(()=>{})}
}
if(require.main===module)main().catch(e=>{console.error('STOPPED:',e.message);process.exitCode=1});
