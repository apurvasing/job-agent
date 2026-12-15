'use strict';
const normalize=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();

const RULES=[
 {id:'legal_authorization',pattern:/\b(work authorization|authorized to work|legally authorized|visa sponsorship|sponsorship required|right to work)\b/,sensitive:true},
 {id:'demographic',pattern:/\b(gender|sex|race|ethnicity|disability|veteran|sexual orientation|date of birth|marital status|religion)\b/,sensitive:true},
 {id:'criminal_history',pattern:/\b(criminal record|conviction|felony|background check)\b/,sensitive:true},
 {id:'salary_expectation',pattern:/\b(expected salary|desired salary|salary expectation|expected compensation|desired compensation|expected ctc|ectc)\b/,knownFact:'expected_compensation'},
 {id:'current_compensation',pattern:/\b(current salary|current ctc|current compensation|current package)\b/,knownFact:'current_compensation'},
 {id:'notice_period',pattern:/\b(notice period|days of notice|joining availability|when can you join)\b/,knownFact:'notice_period'},
 {id:'experience_years',pattern:/\b(years of experience|how many years|experience in product management)\b/,knownFact:'experience_years'},
 {id:'contact',pattern:/\b(email address|phone number|mobile number|contact number)\b/,knownFact:'contact'}
];
function classifyQuestion(label,required=false){
 const raw=String(label||'').trim(), value=normalize(raw);
 if(!value)return {category:'unknown',action:required?'human_required':'skip',reason:'Question has no readable label.'};
 const match=RULES.find(rule=>rule.pattern.test(value));
 if(!match)return {category:'unknown',action:required?'human_required':'skip',reason:'No verified answer rule matches this question.'};
 if(match.sensitive)return {category:match.id,action:'human_required',reason:'Sensitive legal or demographic question must be answered by the candidate.'};
 return {category:match.id,action:'verified_fact_only',fact:match.knownFact};
}
function classifyFields(fields=[]){
 return fields.map(field=>({label:String(field.label||''),required:!!field.required,...classifyQuestion(field.label,!!field.required)}));
}
module.exports={classifyQuestion,classifyFields,normalize};
