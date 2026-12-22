'use strict';
// Reusable form helpers. They never submit an application.
async function fillUnique(page,locator,value){
 if(value===undefined||value===null||String(value).trim()==='')return {status:'MISSING'};
 if(await locator.count()!==1)return {status:'AMBIGUOUS'};
 if(!await locator.isVisible())return {status:'HIDDEN'};
 await locator.fill(String(value),{timeout:5000});
 return {status:await locator.inputValue()===String(value)?'VERIFIED':'FAILED'};
}
async function fillPhone(page,locator,value){
 if(value===undefined||value===null||!String(value).trim())return {status:'MISSING'};
 if(await locator.count()!==1||!await locator.isVisible())return {status:'UNAVAILABLE'};
 const raw=String(value).replace(/\D/g,'');
 // Kula's country selector already contains +91. The adjacent input expects
 // only the 10-digit Indian national number, not another +91 prefix.
 let national=raw;
 if(raw.length===12&&raw.startsWith('91'))national=raw.slice(2);
 else if(raw.length===13&&raw.startsWith('091'))national=raw.slice(3);
 if(!/^[6-9][0-9]{9}$/.test(national))return {status:'INVALID_INDIAN_MOBILE'};
 try{
  await locator.fill(national,{timeout:5000});
  await locator.press('Tab',{timeout:3000});
  const retained=(await locator.inputValue()).replace(/\D/g,'');
  return {status:retained===national?'VERIFIED':'FAILED',reason:retained===national?undefined:'national number not retained'};
 }catch(error){return {status:'FAILED',reason:error.message.slice(0,160)}}
}
async function selectExactOption(page,locator,value){
 if(!value)return {status:'MISSING'};
 if(await locator.count()!==1||!await locator.isVisible())return {status:'UNAVAILABLE'};
 await locator.fill(String(value),{timeout:5000});
 const option=page.getByRole('option',{name:String(value),exact:true});
 if(await option.count()!==1||!await option.isVisible())return {status:'NO_EXACT_MATCH'};
 await option.click({timeout:5000});
 return {status:'SELECTED',value:String(value)};
}
async function uploadUniqueResume(page,pdfPath){
 const fs=require('fs'),path=require('path');
 if(path.extname(pdfPath).toLowerCase()!=='.pdf'||!fs.existsSync(pdfPath))throw Error('Audited PDF not found');
 const inputs=page.locator('input[type=file]');
 const found=await inputs.evaluateAll(els=>els.map((e,index)=>({index,label:[...(e.labels||[])].map(x=>x.textContent).join(' ')})).filter(x=>/resume|curriculum vitae|\bcv\b/i.test(x.label)));
 if(found.length!==1)return {status:'AMBIGUOUS_RESUME_INPUT'};
 const input=inputs.nth(found[0].index);
 await input.setInputFiles(pdfPath,{timeout:8000});
 const proof=await input.evaluate(e=>({name:e.files?.[0]?.name,size:e.files?.[0]?.size}));
 const stat=fs.statSync(pdfPath);
 return {status:proof.name===path.basename(pdfPath)&&proof.size===stat.size?'INPUT_VERIFIED_SERVER_UNCONFIRMED':'FAILED',...proof};
}
module.exports={fillUnique,fillPhone,selectExactOption,uploadUniqueResume};
