'use strict';
const OpenAI=require('openai');
const tidy=x=>String(x||'').trim();
async function fillAI(page,profile){
 const name=tidy(profile.fullName).split(/\s+/);
 const facts={};
 if(name.length>1){facts.givenName=name[0];facts.familyName=name.slice(1).join(' ');}
 for(const [k,aliases] of Object.entries({email:['email'],phone:['phone'],city:['city'],postalCode:['postalCode','pincode','zipCode'],address:['addressLine1','address1','address']})){
  const key=aliases.find(a=>tidy(profile[a]));
  if(key)facts[k]=tidy(profile[key]);
 }
 // Address facts must exist in the saved profile; AI never invents them.
 const address=profile.address&&typeof profile.address==='object'?profile.address:{};
 for(const [name,keys] of Object.entries({
  address:['line1','addressLine1','street'],city:['city'],
  postalCode:['postalCode','zip','pincode']
 })){
  if(facts[name])continue;
  const key=keys.find(k=>typeof address[k]==='string'&&address[k].trim());
  if(key)facts[name]=address[key].trim();
 }
 const fields=await page.evaluate(()=>{
  const visible=e=>!!e.getClientRects().length;
  const elems=[...document.querySelectorAll('input')].filter(e=>visible(e)&&['text','email','tel'].includes(e.type)&&!e.disabled);
  return elems.map((e,i)=>{e.setAttribute('data-jobagent-ai-input',String(i));return {i,label:[...(e.labels||[])].map(x=>x.innerText.trim()).join(' ')||e.getAttribute('aria-label')||'',type:e.type,filled:!!e.value};});
 });
 if(!process.env.OPENAI_API_KEY)return {filled:[],skipped:'OPENAI_API_KEY absent'};
 let result;
 try { result=await new OpenAI({apiKey:process.env.OPENAI_API_KEY}).responses.create({
  model:process.env.FORM_AGENT_MODEL||'gpt-6-luna',
  input:[{role:'system',content:'Return only JSON {"matches":[{"i":0,"fact":"givenName"}]}. Match unfilled form labels to provided fact keys. Never map phone to country code. Skip uncertain fields. Do not invent facts.'},
  {role:'user',content:JSON.stringify({fields,facts:Object.keys(facts)})}],
  max_output_tokens:1000
 }); } catch(e) {
  return {filled:[],unresolved:[],skipped:'AI request failed: '+String(e.message||e).slice(0,180)};
 }
 let parsed;try{parsed=JSON.parse(result.output_text);}catch{return {filled:[],skipped:'Invalid AI mapping response'};}
 const filled=[],unresolved=[],used=new Set();
 for(const m of Array.isArray(parsed.matches)?parsed.matches:[]){
  const field=fields.find(f=>f.i===m.i);
  if(!field||field.filled||used.has(m.i)||!Object.hasOwn(facts,m.fact))continue;
  // Semantic AI may interpret labels, but cannot edit employment, education,
  // dates, job titles, qualification or credentials from profile facts.
  if(/country|territory|dial|calling|phone code|extension|otp|verification/i.test(field.label))continue;
  if(/experience|employer|company|organization|position|job title|role|designation|education|university|college|school|degree|major|field of study|graduat|from date|to date|start date|end date|month|year|gpa|grade|certification/i.test(field.label))continue;
  if(m.fact==='phone'&&!/phone|mobile|contact number/i.test(field.label))continue;
  used.add(m.i);
  // Resolve against tagged, live DOM; never trust model-generated selectors.
  const selector=page.locator('[data-jobagent-ai-input="'+m.i+'"]');
  if(await selector.count()!==1){unresolved.push(field.label);continue;}
  const current=await selector.evaluate(e=>({
   label:[...(e.labels||[])].map(x=>x.innerText.trim()).join(' ')||e.getAttribute('aria-label')||'',
   value:e.value,visible:!!e.getClientRects().length,type:e.type
  })).catch(()=>null);
  if(!current||current.label!==field.label||!current.visible||current.value||current.type!==field.type){
   unresolved.push(field.label);continue;
  }
  await selector.fill(facts[m.fact],{timeout:3500});
  if(await selector.inputValue()===facts[m.fact])filled.push({label:field.label,fact:m.fact});
 }
 return {filled,unresolved,model:process.env.FORM_AGENT_MODEL||'gpt-6-luna',factsAvailable:Object.keys(facts)};
}

module.exports={fillAI};
