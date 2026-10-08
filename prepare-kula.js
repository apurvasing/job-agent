'use strict';
// Prepare the already-captured Kula job without recapturing or overwriting its JD.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {spawnSync}=require('child_process');
const {loadJobContext}=require('./job-context');
const ID='c3c800187e0b8f0101e0';
function run(file){
 console.log('\nRUN:',file);
 const r=spawnSync(process.execPath,[path.join(__dirname,file)],{cwd:__dirname,stdio:'inherit',env:process.env,timeout:180000});
 if(r.error||r.status!==0)throw Error(file+' failed: '+(r.error?.message||r.status));
}
function main(){
 const job=loadJobContext(ID),current=JSON.parse(fs.readFileSync(path.join(__dirname,'current_job.json'),'utf8'));
 const digest=crypto.createHash('sha256').update(String(current.description||'').trim()).digest('hex');
 if(digest!==job.jdSha256||current.company!==job.company||current.title!==job.title)throw Error('Saved JD differs from captured Wadhwani AI context');
 const master=path.join(__dirname,'master_cv.txt');
 if(!fs.existsSync(master)||fs.statSync(master).size<500)throw Error('master_cv.txt missing or too short. Restore your verified master CV locally; do not use guessed information.');
 if(!process.env.OPENAI_API_KEY)throw Error('OPENAI_API_KEY not available in this terminal session');
 run('tailor-cv.js');
 run('audit-cv.js');
 const audit=JSON.parse(fs.readFileSync('cv_audit.json','utf8'));
 if(audit.status!=='PASS')throw Error('Factual audit did not PASS');
 run('validate-cv.js');
 run('generate-cv.js');
 const safe=x=>String(x).replace(/[^a-zA-Z0-9]+/g,'_').replace(/^_+|_+$/g,'');
 const pdf=path.join(__dirname,'CV',safe(job.company),safe(job.title),'Apurva_Singh_CV.pdf');
 if(!fs.existsSync(pdf)||fs.statSync(pdf).size<1000)throw Error('Generated PDF missing or invalid');
 console.log('\nCV READY:',pdf);
 console.log('Run node kula-finish.js --inspect then --fill to continue. NEVER auto-submits.');
}
try{main()}catch(e){console.error('STOPPED:',e.message);process.exitCode=1}
