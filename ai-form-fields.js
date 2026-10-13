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


async function selectPhoneCode(page,profile){
 const country=String(profile.country||profile.address?.country||'').trim();
 if(!country)return {status:'missing-verified-country'};
 const probe=await page.evaluate(()=>{
   const vis=e=>!!e.getClientRects().length;
   const clean=s=>String(s||'').replace(/\s+/g,' ').trim();
   const label=e=>{
     const own=[...(e.labels||[])].map(l=>clean(l.textContent)).join(' ')||
       clean(e.getAttribute('aria-label'));
     if(own)return own;
     for(let p=e.parentElement,d=0;p&&d<5;p=p.parentElement,d++){
       const direct=[...p.querySelectorAll('label,[data-automation-id="formFieldLabel"]')]
         .filter(vis).map(l=>clean(l.textContent));
       if(direct.length===1 && /country.*territory phone code/i.test(direct[0]))
         return direct[0];
     }
     return '';
   };
   const items=[...document.querySelectorAll('button,[role="combobox"],select,input[role="combobox"]')]
     .filter(vis);
   const matching=items.filter(e=>/country.*territory phone code/i.test(label(e)));
   document.querySelectorAll('[data-jobagent-phone-code]').forEach(e=>e.removeAttribute('data-jobagent-phone-code'));
   if(matching.length===1)matching[0].setAttribute('data-jobagent-phone-code','1');
   return {count:matching.length,existing:matching.map(e=>clean(e.innerText||e.value)),
     relevant:items.map(e=>({label:label(e),text:clean(e.innerText).slice(0,60)}))
       .filter(x=>/phone|country|territory/i.test(x.label)).slice(0,12)};
 });
 if(probe.count!==1)return {status:'control-not-unique',...probe};
 const dropdown=page.locator('[data-jobagent-phone-code="1"]');
 if(probe.existing[0] && /\+\d/.test(probe.existing[0]))
   return {status:'already-chosen',value:probe.existing[0]};
 await dropdown.click({timeout:4000});
 const matches=await page.evaluate(expected=>{
   const vis=e=>!!e.getClientRects().length;
   const choices=[...document.querySelectorAll('[role="option"],[role="menuitem"],[data-automation-id*="promptOption"]')]
     .filter(vis);
   const selected=choices.filter(e=>String(e.innerText||'').toLowerCase().includes(expected.toLowerCase()));
   document.querySelectorAll('[data-jobagent-phone-choice]').forEach(e=>e.removeAttribute('data-jobagent-phone-choice'));
   if(selected.length===1)selected[0].setAttribute('data-jobagent-phone-choice','1');
   return {count:selected.length,options:choices.length};
 },country);
 if(matches.count!==1){
   await dropdown.press('Escape').catch(()=>{});
   return {status:'country-not-unique',country,matches};
 }
 await page.locator('[data-jobagent-phone-choice="1"]').click({timeout:4000});
 const selected=await dropdown.innerText().catch(()=> '');
 return {status:selected.toLowerCase().includes(country.toLowerCase())?'selected':'not-verified',
   country,display:selected.slice(0,80)};
}
module.exports={fillAI,selectPhoneCode};
