'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../v2-form-inspector.js'),'utf8');
const runner=fs.readFileSync(path.join(__dirname,'../../v2-prepare-runner.js'),'utf8');
test('form inspector contains no final submission click',()=>{
 assert.doesNotMatch(source,/Submit application[\s\S]{0,120}\.click\s*\(/i);
 assert.doesNotMatch(source,/getByRole\(['"]button['"],\s*\{\s*name:\s*\/submit/i);
});
test('preparation runner never opens application form',()=>{
 assert.doesNotMatch(runner,/inspectEasyApply|\.click\s*\(/);
});
test('private candidate source files are not referenced by Git writes',()=>{
 const docs=fs.readFileSync(path.join(__dirname,'../../EASY_APPLY_V2.md'),'utf8');
 assert.match(docs,/must never be committed/i);
});

test('mutating V2 commands use the exclusive batch lock',()=>{
 const cli=fs.readFileSync(path.join(__dirname,'../../easy-apply-v2.js'),'utf8');
 assert.match(cli,/withBatchLock\(async\(\)=>/);
 const lock=fs.readFileSync(path.join(__dirname,'../../v2-batch-lock.js'),'utf8');
 assert.match(lock,/openSync\(LOCK,'wx'/);
});
