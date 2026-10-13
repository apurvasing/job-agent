'use strict';
const fs=require('node:fs'),path=require('node:path');
async function upload(page,prepared){
 const pdf=prepared.pdf;
 if(!pdf||!fs.existsSync(pdf)||fs.statSync(pdf).size<1000)return {status:'blocked',reason:'Audited PDF missing'};
 const fd=fs.openSync(pdf,'r'),header=Buffer.alloc(5);
 try{fs.readSync(fd,header,0,5,0);}finally{fs.closeSync(fd);}
 if(header.toString()!=='%PDF-')return {status:'blocked',reason:'File signature not PDF'};
 const filename=path.basename(pdf);
 const observed=await page.evaluate(name=>{
  const inputs=[...document.querySelectorAll('input[type="file"]')];
  const existing=inputs.some(e=>[...(e.files||[])].some(f=>f.name===name));
  const listing=(document.body.innerText||'').includes(name);
  const options=inputs.map((e,i)=>({i,accept:e.accept||'',multiple:e.multiple,
   hint:(e.closest('[data-automation-id*="file"],section,[role="group"]')?.innerText||'').slice(0,160)}));
  inputs.forEach((e,i)=>e.setAttribute('data-jobagent-cv-input',String(i)));
  return {existing,listing,options};
 },filename);
 if(observed.existing||observed.listing)return {status:'already-listed',filename};
 const options=observed.options.filter(x=>!x.accept||/pdf/i.test(x.accept));
 const candidates=options.filter(x=>/resume|cv|upload/i.test(x.hint));
 const choices=candidates.length===1?candidates:options.length===1?options:[];
 if(choices.length!==1)return {status:'blocked',reason:'Resume upload input not unique',inputs:observed.options};
 try{await page.locator('[data-jobagent-cv-input="'+choices[0].i+'"]').setInputFiles(pdf,{timeout:8000});}
 catch(e){return {status:'blocked',reason:'PDF selection failed',detail:String(e.message||e).slice(0,150)};}
 await page.waitForTimeout(550);
 const proof=await page.evaluate(name=>({
   selected:[...document.querySelectorAll('input[type="file"]')].some(e=>[...(e.files||[])].some(f=>f.name===name)),
   listed:(document.body.innerText||'').includes(name)
 }),filename);
 return {status:proof.listed?'listed-in-form':proof.selected?'selected-in-file-input':'unverified',
   filename,...proof,submitted:false};
}
module.exports={upload};
