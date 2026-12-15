'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');

test('batch lock rejects a second worker and releases after completion',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'job-agent-lock-'));
 try {
  const script=`
   const {withBatchLock}=require('./v2-batch-lock');
   (async()=>{
    let rejected=false;
    await withBatchLock(async()=>{
     try { await withBatchLock(async()=>{}); }
     catch(error) { rejected=/Another V2 batch/.test(error.message); }
    });
    if(!rejected) throw new Error('Concurrent worker was not rejected');
    const lock=require('node:path').join(process.env.JOB_AGENT_V2_ROOT,'batch.lock');
    if(require('node:fs').existsSync(lock)) throw new Error('Lock was not released');
   })().catch(error=>{console.error(error);process.exit(1);});
  `;
  const result=spawnSync(process.execPath,['-e',script],{
   encoding:'utf8',env:{...process.env,JOB_AGENT_V2_ROOT:root}
  });
  assert.equal(result.status,0,result.stderr||result.stdout);
 } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
