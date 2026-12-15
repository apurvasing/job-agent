'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {classifyQuestion,classifyFields}=require('../../v2-question-policy');

test('sensitive legal and demographic questions always require candidate input',()=>{
 for(const label of ['Are you legally authorized to work in India?','Will you require visa sponsorship?','What is your gender?','Please disclose your disability status','Have you ever been convicted of a felony?']){
  assert.equal(classifyQuestion(label,true).action,'human_required',label);
 }
});
test('known factual screening topics are routed only to verified facts',()=>{
 assert.deepEqual(classifyQuestion('What is your notice period?',true),{
  category:'notice_period',action:'verified_fact_only',fact:'notice_period'
 });
 assert.equal(classifyQuestion('What is your expected CTC?',true).fact,'expected_compensation');
 assert.equal(classifyQuestion('How many years of product management experience?',true).fact,'experience_years');
});
test('unknown mandatory questions are never guessed',()=>{
 const result=classifyQuestion('Describe your experience with medical devices',true);
 assert.equal(result.category,'unknown');
 assert.equal(result.action,'human_required');
});
test('optional unknown questions may be skipped',()=>{
 assert.equal(classifyQuestion('Preferred office snack?',false).action,'skip');
});
test('field classification preserves required state and label',()=>{
 const result=classifyFields([{label:'Gender',required:true},{label:'Notice period',required:false}]);
 assert.equal(result[0].action,'human_required');
 assert.equal(result[1].required,false);
});
