'use strict';
// Evidence-gated AI skills shortlist for Workday. Never invent a skill,
// never call a browser control, and never auto-submit.
const fs=require('node:fs'),path=require('node:path');
const OpenAI=require('openai');
const MODEL=process.env.FORM_AGENT_MODEL||'gpt-6-luna';
const SKILLS=[
 'Product Management','Product Strategy','Product Roadmapping','Product Requirements',
 'Stakeholder Management','Agile Methodologies','Scrum','Kanban','SAFe','Jira',
 'User Acceptance Testing','A/B Testing','Product Analytics','SQL','Tableau',
 'Google Analytics','Firebase','MongoDB','API Integration','REST APIs',
 'Salesforce','Salesforce Service Cloud','Salesforce Experience Cloud',
 'Salesforce Agentforce','CRM','Zoho CRM','Automation','Workflow Automation',
 'Generative AI','Large Language Models','Retrieval-Augmented Generation',
 'AI Agents','Dialogflow CX','OpenAI API','Google Gemini','Prompt Engineering',
 'Chatbots','Customer Experience','Customer Support','Mobile Applications',
 'Android','iOS','Flutter','Java','PHP','WordPress','HTML',
 'Payments','Tokenization','Transaction Monitoring','Responsible Gaming',
 'SAP','Oracle Fusion','Workday','Clevertap','Hotjar','UXCam',
 'Branch.io','Shopify','Search Optimization','Data Analysis'
];
const norm=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
function evidence(s,needle){
 const n=norm(needle),hay=norm(s);
 return n&&hay.includes(n);
}
function sources(root=__dirname){
 const master=fs.readFileSync(path.join(root,'master_cv.txt'),'utf8');
 const cv=fs.readFileSync(path.join(root,'tailored_cv.json'),'utf8');
 const audit=JSON.parse(fs.readFileSync(path.join(root,'cv_audit.json'),'utf8'));
 if(audit.status!=='PASS'||(audit.unsupportedClaims||[]).length)throw Error('CV audit not clean');
 return {master,cv};
}
async function suggest(root=__dirname){
 const {master,cv}=sources(root);
 const combined=master+'\n'+cv;
 const shortlist=SKILLS.filter(s=>evidence(combined,s));
 const optional=shortlist.filter(s=>evidence(master,s));
 if(!optional.length)throw Error('No explicit skills supported by verified master CV');
 const key=process.env.OPENAI_API_KEY;
 let ranked=optional,reason='CV evidence order; no API key';
 if(key){
   const api=new OpenAI({apiKey:key});
   const response=await api.responses.create({model:MODEL,
     input:[{role:'system',content:'Rank explicitly verified CV skills for a Product Manager - Tools and Automation application. Return only comma-separated items drawn verbatim from the provided list, no additional skills or statements.'},
       {role:'user',content:'Allowed verified skills: '+optional.join(', ')}],
     max_output_tokens:800});
   const output=response.output_text||'';
   const picks=output.split(',').map(x=>x.trim());
   ranked=[...new Set(picks)].filter(x=>optional.some(a=>norm(a)===norm(x)))
     .concat(optional.filter(x=>!picks.some(p=>norm(p)===norm(x))));
   reason='AI-ranked, whitelisted by explicit master CV evidence';
 }
 console.log('SKILLS FOR WORKDAY (candidate list, not yet entered):');
 console.log(JSON.stringify({model:key?MODEL:null,reason,skills:ranked,verifiedCount:ranked.length},null,2));
 return ranked;
}
if(require.main===module)suggest().catch(e=>{console.error('SKILL SUGGESTION STOPPED:',e.message);process.exitCode=1;});
module.exports={suggest,SKILLS,norm,evidence};
