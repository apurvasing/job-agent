'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseSavedJobCard}=require('../../saved-jobs-parser');

test('parses LinkedIn verified-job card without duplicating its badge text',()=>{
 const job=parseSavedJobCard({
  jobId:'4461328533',
  titleText:'Staff Product Manager (Verified job)Staff Product Manager',
  accessibleTitle:'Staff Product Manager',
  companyText:'Xometry, Inc. · Bengaluru (Hybrid)',
  easyApply:true
 });
 assert.equal(job.title,'Staff Product Manager');
 assert.equal(job.company,'Xometry, Inc.');
 assert.equal(job.easyApply,true);
});

test('parses a non-verified job card',()=>{
 const job=parseSavedJobCard({
  jobId:'4492573387',
  titleText:'Product Manager - AI / B2B SaaS/Martech',
  companyText:'Modlix · Bengaluru (On-site)',
  easyApply:true
 });
 assert.equal(job.title,'Product Manager - AI / B2B SaaS/Martech');
 assert.equal(job.company,'Modlix');
});

test('rejects cards without a reliable title or employer',()=>{
 assert.throws(()=>parseSavedJobCard({jobId:'4461328533',titleText:'Easy Apply',companyText:''}),/reliable job title or employer/);
});
