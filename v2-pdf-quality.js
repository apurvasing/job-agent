'use strict';
const fs=require('node:fs');
const cp=require('node:child_process');

function command(name,args){
  const r=cp.spawnSync(name,args,{encoding:'utf8',timeout:20000,maxBuffer:2*1024*1024});
  if(r.error) throw new Error(name+' is required for PDF QA but could not run: '+r.error.message);
  if(r.status!==0) throw new Error(name+' failed: '+String(r.stderr||r.stdout||'').slice(0,500));
  return String(r.stdout||'');
}
function inspectPdf(pdfPath){
  if(!fs.existsSync(pdfPath)) throw new Error('PDF file missing.');
  const stat=fs.statSync(pdfPath);
  if(stat.size<1500) throw new Error('PDF is unexpectedly small; refusing review handoff.');
  const info=command('pdfinfo',[pdfPath]);
  const pages=Number((info.match(/^Pages:\s+(\d+)/m)||[])[1]);
  if(pages!==2) throw new Error('CV must be exactly 2 pages; generated PDF has '+(Number.isFinite(pages)?pages:'unknown')+'.');
  const text=command('pdftotext',['-layout',pdfPath,'-']);
  const normalized=text.replace(/\s+/g,' ').trim();
  if(normalized.length<500) throw new Error('PDF text extraction is empty or incomplete.');
  if(/undefined|null|null null|lorem ipsum/i.test(normalized)) throw new Error('PDF contains a placeholder or invalid text token.');
  return {pages,sizeBytes:stat.size,extractedCharacters:normalized.length};
}
module.exports={inspectPdf};
