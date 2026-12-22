'use strict';
const fs=require('node:fs'),path=require('node:path');
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
function workplace(record,master,work){
 const explicit=[record.location,record.workLocation,record.city].find(x=>typeof x==='string'&&x.trim());
 if(explicit && norm(master).includes(norm(explicit)))return {value:explicit.trim(),source:'audited CV location'};
 // Per-job local overrides can be added by the user without committing personal
 // data to the repository. Require exact company and title identity.
 const local=path.join(work,'verified_work_locations.json');
 if(fs.existsSync(local)){
  let items;try{items=JSON.parse(fs.readFileSync(local,'utf8'));}catch{return {reason:'Invalid verified_work_locations.json'};}
  const row=Array.isArray(items)?items.find(x=>norm(x.company)===norm(record.company)&&norm(x.title)===norm(record.title)):null;
  if(row && typeof row.location==='string' && row.location.trim() && row.verified===true)
   return {value:row.location.trim(),source:'explicit locally verified location'};
 }
 // Workplace cities explicitly stated in the candidate's earlier employment
 // history. Do not extrapolate Gurgaon to employers without that evidence.
 const employer=norm(record.company);
 if(employer==='junglee games'||employer.includes('spicejet')||
    employer.includes('zenten')||employer.includes('ezkarma'))
  return {value:'Gurgaon',source:'candidate-confirmed employer city'};
 // Detect a city on the SAME employer line or immediately following header,
 // never inherit a residence address or a city from a different job.
 const lines=master.split(/\r?\n/);
 const hits=lines.map((line,i)=>({line,i})).filter(x=>norm(x.line).includes(norm(record.company)));
 if(hits.length===1){
  const {line,i}=hits[0];
  const nearby=[line,lines[i+1]||''].join(' ');
  const cities=['Gurgaon','[REDACTED_CITY]','Bangalore','Bengaluru','New Delhi','Delhi','Noida','Mumbai','Hyderabad','Pune','Chandigarh'];
  const matches=cities.filter(city=>new RegExp('(?:^|[,|()\\s])'+city+'(?:[,|()\\s]|$)','i').test(nearby));
  if(matches.length===1)return {value:matches[0],source:'same employer header in master CV'};
 }
 return {reason:'No verified workplace city for this employer'};
}
module.exports={workplace};
