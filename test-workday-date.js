'use strict';
const assert=require('node:assert/strict');
const {fillNumericSpinbutton,matches}=require('./workday-date-controls');
function makePage({role='spinbutton',type='number',reject=false}={}){
  let value='',typed=[],tabs=0;
  const field={
    count:async()=>1,
    isDisabled:async()=>false,
    evaluate:async(fn)=>fn({
      tagName:'INPUT',type,
      getAttribute:k=>k==='role'?role:k==='data-automation-id'?'dateSectionMonth-input':null,
      readOnly:false,disabled:false
    }),
    fill:async text=>{
      typed.push(text);
      value=reject?'':text;
    },
    inputValue:async()=>value,
    press:async()=>{tabs++;}
  };
  return {page:{locator:()=>field,waitForTimeout:async()=>{}},
    get typed(){return typed;},get tabs(){return tabs;}};
}
(async()=>{
  const date={month:11,year:2021};
  const month=makePage();
  const result=await fillNumericSpinbutton(month.page,'Month',0,date);
  assert.equal(result.done,true,'Numeric month must be accepted');
  assert.deepEqual(month.typed,['11'],'Must enter 11, not November');
  assert.equal(month.tabs,0,'Month must remain until Year is filled');
  const year=makePage();
  const yr=await fillNumericSpinbutton(year.page,'Year',0,date);
  assert.equal(yr.done,true);
  assert.deepEqual(year.typed,['2021']);
  assert.equal(year.tabs,1,'Year can commit by leaving the control');
  const invalid=makePage({reject:true});
  assert.equal((await fillNumericSpinbutton(invalid.page,'Month',0,date)).done,false);
  const unknown=makePage({role:'textbox',type:'text'});
  assert.equal((await fillNumericSpinbutton(unknown.page,'Month',0,date)).done,false);
  assert.equal(matches('Month','11',date),true);
  assert.equal(matches('Month','November',date),true);
  assert.equal(matches('Month','12',date),false);
  assert.equal(matches('Year','2021',date),true);
  console.log('PASS: Workday numeric month/year spinbuttons, 11/2021 exact matching and safe rejection.');
})().catch(e=>{console.error(e);process.exitCode=1;});
