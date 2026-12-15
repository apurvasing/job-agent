'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {copyWorkspaceFiles,CV_WORKSPACE_DEPENDENCIES}=require('../../v2-cv-preparer');

function fixture(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'v2-cv-copy-'));
 const work=path.join(root,'isolated','cv');
 fs.mkdirSync(work,{recursive:true});
 return {root,work};
}

test('isolated CV copy includes the explicit tailor-cv integrity dependency only',()=>{
 const {root,work}=fixture();
 try{
  for(const name of ['master_cv.txt','profile.json','tailor-cv.js','audit-cv.js','validate-cv.js','generate-cv.js'])
   fs.writeFileSync(path.join(root,name),'fixture:'+name);
  fs.writeFileSync(path.join(root,'v2-cv-integrity.js'),'module.exports={fixture:true};\n');
  fs.writeFileSync(path.join(root,'.env'),'OPENAI_API_KEY=must-not-copy');
  fs.writeFileSync(path.join(root,'unrelated.js'),'must-not-copy');
  copyWorkspaceFiles(root,work);
  assert.deepEqual(CV_WORKSPACE_DEPENDENCIES,['v2-cv-integrity.js']);
  assert.equal(fs.readFileSync(path.join(work,'v2-cv-integrity.js'),'utf8'),'module.exports={fixture:true};\n');
  assert.equal(fs.existsSync(path.join(work,'.env')),false);
  assert.equal(fs.existsSync(path.join(work,'unrelated.js')),false);
  assert.deepEqual(fs.readdirSync(work).sort(),[
   'audit-cv.js','generate-cv.js','master_cv.txt','profile.json','tailor-cv.js','v2-cv-integrity.js','validate-cv.js'
  ]);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('missing required CV workspace dependency fails clearly before copying files',()=>{
 const {root,work}=fixture();
 try{
  for(const name of ['master_cv.txt','profile.json','tailor-cv.js','audit-cv.js','validate-cv.js','generate-cv.js'])
   fs.writeFileSync(path.join(root,name),'fixture:'+name);
  assert.throws(()=>copyWorkspaceFiles(root,work),/Missing required CV workspace dependency file\(s\): v2-cv-integrity\.js/);
  assert.deepEqual(fs.readdirSync(work),[]);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
