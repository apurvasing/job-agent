'use strict';
// Offline tests for conservative activation-claim repair. Uses only a
// temporary directory. Never touches real CV or Workday application files.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawnSync}=require('node:child_process');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'cv-repair-fixture-'));
const src=path.join(__dirname,'repair-cv.js'),script=path.join(tmp,'repair-cv.js');
const write=(name,obj)=>fs.writeFileSync(path.join(tmp,name),typeof obj==='string'?obj:JSON.stringify(obj,null,2));
const read=name=>JSON.parse(fs.readFileSync(path.join(tmp,name),'utf8'));
const job={company:'Example Employer',title:'Example PM',url:'https://example.org/role',
  description:'A safe job description',extractedAt:'2026-10-12T00:00:00Z'};
const cv={
  target:{company:'Example Employer',role:'Example PM'},
  headline:'Product Management | Product Activation',
  profile:'Improved product activation without supporting documentation. Led product roadmaps and cross-functional launches, collaborating with engineering and analytics teams.',
  coreSkills:['Roadmapping','Activation','Agile','SQL'],
  experience:[{company:'Example Company',title:'Product Owner',dates:'2020-2022',
    bullets:['Increased activation across target cohorts.','Defined roadmap priorities and engineering backlog.']}],
  education:[{degree:'B.Tech',institution:'Example University',dates:'2008-2012'}],
  certifications:['Example Training'],
  atsAlignmentScore:90
};
function audit(claims=[{claim:'Activation across target cohorts',reason:'Activation unsupported by master CV'}]){
  return {status:'FAIL',unsupportedClaims:claims,
    summary:'Activation claim not supported'};
}
function execute(){
  const r=spawnSync(process.execPath,[script],{cwd:tmp,encoding:'utf8'});
  return {code:r.status,out:r.stdout+' '+r.stderr};
}
try{
  fs.copyFileSync(src,script);
  write('master_cv.txt','Confirmed product roadmap management; confirmed engineer collaboration');
  write('current_job.json',job);
  write('tailored_cv.json',cv);
  write('cv_audit.json',audit());
  const success=execute();
  assert.equal(success.code,0,success.out);
  const after=read('tailored_cv.json');
  assert.deepEqual(after.target,cv.target);
  assert.deepEqual(after.education,cv.education);
  assert.deepEqual(after.certifications,cv.certifications);
  assert.equal(after.experience[0].company,cv.experience[0].company);
  assert.ok(!JSON.stringify(after).toLowerCase().includes('activation'));
  assert.equal(read('cv_audit.json').status,'FAIL','A repair must never approve itself');
  const backup=fs.readdirSync(path.join(tmp,'application_sessions'))
    .filter(n=>n.startsWith('cv-before-activation-repair-'));
  assert.equal(backup.length,1);
  // Missing/non-activation claim must fail before modifying CV.
  write('tailored_cv.json',cv);
  write('cv_audit.json',audit([{claim:'Claimed HIPAA compliance',reason:'No evidence'}]));
  const original=fs.readFileSync(path.join(tmp,'tailored_cv.json'),'utf8');
  const refusal=execute();
  assert.notEqual(refusal.code,0);
  assert.equal(fs.readFileSync(path.join(tmp,'tailored_cv.json'),'utf8'),original);
  // If a profile has only one unsupported sentence, refuse rather than empty it.
  const unsafe={...cv,profile:'I owned end-to-end activation strategy.'};
  write('tailored_cv.json',unsafe);
  write('cv_audit.json',audit());
  const beforeUnsafe=fs.readFileSync(path.join(tmp,'tailored_cv.json'),'utf8');
  const unsafeRun=execute();
  assert.notEqual(unsafeRun.code,0);
  assert.equal(fs.readFileSync(path.join(tmp,'tailored_cv.json'),'utf8'),beforeUnsafe);
  console.log('PASS: Activation removal, preserved locked fields, audit remains FAIL, safe refusals.');
}finally{
  fs.rmSync(tmp,{recursive:true,force:true});
}
