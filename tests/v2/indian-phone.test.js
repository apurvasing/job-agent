'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizeIndianMobilePhone,verifyIndianMobileFillResult,assessIndianMobilePrefill,isIndiaPlus91Code}=require('../../v2-indian-phone');
const {fillVerifiedTextField}=require('../../linkedin-easy-apply-shared');

test('normalizes verified Indian mobile formats to ten national digits',()=>{
 for(const value of [
  '9876543210','+91 98765 43210','+91 (98765) 43210','91-9876543210','09876543210'
 ])assert.equal(normalizeIndianMobilePhone(value),'9876543210',value);
});

test('rejects invalid or ambiguous Indian mobile values',()=>{
 for(const value of [
  '',null,undefined,9876543210,'1234567890','5876543210','987654321',
  '19876543210','0091 9876543210','+1 9876543210','+91 09876543210',
  '+91 91 9876543210','98765abc210','9876543210 ext 4','++91 9876543210'
 ])assert.equal(normalizeIndianMobilePhone(value),null,String(value));
});

test('mobile fill is verified only when the read-back matches national digits',()=>{
 assert.equal(verifyIndianMobileFillResult('9876543210',{status:'verified',value:'98765 43210'}),true);
 assert.equal(verifyIndianMobileFillResult('9876543210',{status:'verified',value:'9876543211'}),false);
 assert.equal(verifyIndianMobileFillResult('9876543210',{status:'verified',value:'+91 9876543210'}),false,
  'the mobile input must contain national digits while +91 remains in its own selector');
 assert.equal(verifyIndianMobileFillResult('9876543210',{status:'not-retained',value:'9876543210'}),false);
});

test('shared text filler returns actual DOM read-back for mobile verification',async()=>{
 const actual='9876543210';let requested='';
 const locator={count:async()=>1,click:async()=>{},pressSequentially:async value=>{requested=value;},inputValue:async()=>actual};
 const page={waitForTimeout:async()=>{}};
 const result=await fillVerifiedTextField(page,{locator:()=>locator},{i:2},'9876543210',{pauseMs:0});
 assert.equal(requested,'9876543210');
 assert.deepEqual(result,{status:'verified',value:actual});
 assert.equal(verifyIndianMobileFillResult('9876543210',result),true);

 const mismatched='9876543211';
 const mismatchLocator={...locator,inputValue:async()=>mismatched};
 const failed=await fillVerifiedTextField(page,{locator:()=>mismatchLocator},{i:2},'9876543210',{pauseMs:0});
 assert.deepEqual(failed,{status:'not-retained',value:mismatched});
 assert.equal(verifyIndianMobileFillResult('9876543210',failed),false);
});

test('prefilled mobile values are kept, normalized or stopped based on verified identity',()=>{
 assert.equal(assessIndianMobilePrefill('9876543210','9876543210'),'keep',
  'an exact ten-digit national value is left unchanged');
 assert.equal(assessIndianMobilePrefill('9876543210','+91 98765 43210'),'rewrite',
  'the same verified number with a country prefix must be rewritten as national digits');
 assert.equal(assessIndianMobilePrefill('9876543210','09876543210'),'rewrite',
  'the same verified number with a trunk prefix must be rewritten as national digits');
 assert.equal(assessIndianMobilePrefill('9876543210','9876543211'),'conflict');
 assert.equal(assessIndianMobilePrefill('9876543210','not a phone'),'conflict');
});

test('India +91 selector matching rejects numeric near matches',()=>{
 for(const label of ['+91','India (+91)','India +91','+91 India'])assert.equal(isIndiaPlus91Code(label),true,label);
 for(const label of ['+910','India (+910)','+91x','India +910','+1 India'])assert.equal(isIndiaPlus91Code(label),false,label);
});
