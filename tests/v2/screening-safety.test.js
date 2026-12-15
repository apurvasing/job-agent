'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const worker=fs.readFileSync(path.join(__dirname,'../../v2-easy-apply-worker.js'),'utf8');
const runner=fs.readFileSync(path.join(__dirname,'../../v2-prepare-runner.js'),'utf8');
const cli=fs.readFileSync(path.join(__dirname,'../../easy-apply-v2.js'),'utf8');

test('expected compensation is never guessed by the application worker',()=>{
 assert.doesNotMatch(worker,/ectc\??\$[\s\S]{0,80}[REDACTED_COMPENSATION]/i);
 assert.match(worker,/Expected compensation is location- and role-dependent/);
});
test('known CV pipeline failures are matched for safe retry',()=>{
 assert.match(runner,/validate-cv\\.js failed/);
 assert.match(runner,/tailor-cv\\.js failed/);
});
test('dashboard and report commands are exposed through the CLI',()=>{
 assert.match(cli,/args\.has\('--dashboard'\)/);
 assert.match(cli,/args\.has\('--report'\)/);
});
