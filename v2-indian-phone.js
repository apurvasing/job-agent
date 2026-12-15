'use strict';

// Convert a verified Indian phone fact into the national number expected by
// LinkedIn's mobile field when the country calling code is selected separately.
function normalizeIndianMobilePhone(value){
 if(typeof value!=='string')return null;
 const raw=value.trim();
 if(!raw||!/^[+]?[0-9\s().-]+$/.test(raw))return null;
 const hasPlus=raw.startsWith('+');
 let digits=raw.replace(/[\s().-]/g,'').replace(/^\+/,'');
 if(hasPlus&&!digits.startsWith('91'))return null;
 if(digits.length===12&&digits.startsWith('91'))digits=digits.slice(2);
 else if(digits.length===11&&digits.startsWith('0'))digits=digits.slice(1);
 if(!/^[6-9][0-9]{9}$/.test(digits))return null;
 return digits;
}

function indianMobileReadbackMatches(expectedNational,actualValue){
 if(!/^[6-9][0-9]{9}$/.test(String(expectedNational||''))||typeof actualValue!=='string')return false;
 const actual=actualValue.trim();
 if(!actual||!/^[0-9\s().-]+$/.test(actual))return false;
 return actual.replace(/[\s().-]/g,'')===expectedNational;
}

function verifyIndianMobileFillResult(expectedNational,fillResult){
 return fillResult?.status==='verified'&&indianMobileReadbackMatches(expectedNational,fillResult.value);
}

function assessIndianMobilePrefill(expectedNational,existingValue){
 if(indianMobileReadbackMatches(expectedNational,existingValue))return 'keep';
 if(normalizeIndianMobilePhone(existingValue)===expectedNational)return 'rewrite';
 return 'conflict';
}

function isIndiaPlus91Code(value){
 const text=String(value||'').trim().replace(/\s+/g,' ');
 const code=/\+91\b/.test(text);
 return code&&(text==='+91'||/\bindia\b/i.test(text));
}

module.exports={normalizeIndianMobilePhone,indianMobileReadbackMatches,verifyIndianMobileFillResult,assessIndianMobilePrefill,isIndiaPlus91Code};
