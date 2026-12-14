'use strict';
const fs=require('node:fs');
const path=require('node:path');
const state=require('./easy-apply-state');
const LOCK=path.join(state.ROOT,'batch.lock');

async function withBatchLock(task){
 fs.mkdirSync(state.ROOT,{recursive:true,mode:0o700});
 let fd;
 try{
  fd=fs.openSync(LOCK,'wx',0o600);
 }catch(error){
  if(error.code!=='EEXIST')throw error;
  let existing={};
  try{existing=JSON.parse(fs.readFileSync(LOCK,'utf8'));}catch{}
  let alive=false;
  if(Number.isInteger(existing.pid)){
   try{process.kill(existing.pid,0);alive=true;}catch(e){alive=e.code==='EPERM';}
  }
  const age=Date.now()-Date.parse(existing.startedAt||0);
  if(alive||!Number.isFinite(age)||age<8*60*60*1000)
   throw new Error('Another V2 batch/prepare/run is active (or its lock is not safely stale). Do not start a second worker.');
  fs.unlinkSync(LOCK);
  fd=fs.openSync(LOCK,'wx',0o600);
 }
 const token={pid:process.pid,startedAt:new Date().toISOString()};
 fs.writeFileSync(fd,JSON.stringify(token)+'\n');
 fs.closeSync(fd);
 try{return await task();}
 finally{
  try{
   const current=JSON.parse(fs.readFileSync(LOCK,'utf8'));
   if(current.pid===token.pid&&current.startedAt===token.startedAt)fs.unlinkSync(LOCK);
  }catch{}
 }
}
module.exports={withBatchLock};
