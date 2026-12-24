'use strict';
// Run from the project backend folder with Node 22. No changes without --apply.
const path = require('node:path');
const {createRequire} = require('node:module');
const local = createRequire(path.resolve('package.json'));
const db = 'aarogya_drishti_bp25';
const host = 'dpg-dclqgtek1f9s738oaldg-a.singapore-postgres.render.com';
const staff = [
 ['Lakshmi Devi (ASHA)','worker','HEALTH_WORKER','PHC Kondapur'],
 ['Dr. Ravi Kumar','officer','MEDICAL_OFFICER','PHC Kondapur'],
 ['Dr. Anitha Rao','specialist','SPECIALIST','District Hospital'],
 ['Suresh Babu','navigator','NAVIGATOR','PHC Kondapur'],
 ['District Admin','admin','DISTRICT_ADMIN',null]
];
const counts = {users:5,patients:4,consents:4,screenings:4,screening_habits:4,screening_symptoms:3,clinical_reviews:2,referrals:1,appointments:1,investigations:1,navigation_tasks:2};
const tables = Object.keys(counts);
function check(ok,message) { if (!ok) throw Object.assign(new Error(message),{safe:true}); }
async function hidden(label) {
 const {createInterface} = require('node:readline/promises');
 const {Writable} = require('node:stream');
 check(process.stdin.isTTY,'Use an interactive PowerShell window.');
 const output = new Writable({write(chunk,enc,done){done();}});
 const rl = createInterface({input:process.stdin,output,terminal:true,historySize:0});
 rl.on('SIGINT',()=>{rl.close();process.exit(1);});
 process.stdout.write(label);
 try { return await rl.question(''); } finally {rl.close();console.log();}
}
async function passwords() {
 const bcrypt = local('bcrypt');
 const seen = new Set(), hashes = [];
 console.log('Save five different passwords in your password manager. Input is hidden.');
 for (const [,alias] of staff) {
  for (;;) {
   const p = await hidden(alias+'@aarogya.demo password (16+ characters, max 72 bytes): ');
   if (p.trim().length<16 || Buffer.byteLength(p)>72 || seen.has(p)) {
    console.log('Choose a unique password within the limits.'); continue;
   }
   if (p!==await hidden('Confirm: ')) {console.log('Mismatch. Try again.');continue;}
   seen.add(p); hashes.push(await bcrypt.hash(p,12)); break;
  }
 }
 return hashes;
}
async function preflight(c) {
 const {rows:[r]} = await c.query('SELECT current_database() AS db, current_user AS usr, (SELECT count(*)::int FROM public.schema_migrations) AS n');
 check(r.db===db && r.usr==='aarogya_user' && r.n===14,'Unexpected database, user or migration count.');
 for (const table of tables) {
  const res = await c.query('SELECT 1 FROM public.'+table+' LIMIT 1');
  check(!res.rowCount,'Stopped. Existing rows in '+table+'. No reseeding.');
 }
}
async function insertDemo(c,hashes) {
 // Table and column names below are fixed. All row values are parameters.
 async function add(t,cols,values,id=false) {
  const args=values.map((_,i)=>'$'+(i+1)).join(',');
  const q='INSERT INTO public.'+t+' ('+cols+') VALUES ('+args+')'+(id?' RETURNING id':'');
  const res=await c.query(q,values);
  if(id) return res.rows[0].id;
 }
 const u=[],p=[],s=[];
 for (const [i,[name,alias,role,phc]] of staff.entries())
  u.push(await add('users','full_name,email,password_hash,role,phc',[name,alias+'@aarogya.demo',hashes[i],role,phc],true));
 const patients=[
  ['One',52,'MALE','Kondapur','East Colony','Kondapur GP','Sangareddy','PHC Kondapur','Hypertension'],
  ['Two',45,'FEMALE','Rampur','Main Road','Rampur GP','Sangareddy','PHC Kondapur','None'],
  ['Three',61,'MALE','Gopalpur','Tanda','Gopalpur GP','Patancheru','PHC Gopalpur','Diabetes'],
  ['Four',38,'FEMALE','Kondapur','West Colony','Kondapur GP','Sangareddy','PHC Kondapur',null]
 ];
 for(const [i,[word,age,gender,...rest]] of patients.entries()) {
  p.push(await add('patients','patient_code,full_name,age,gender,mobile,village,habitation,gram_panchayat,mandal,phc,medical_history,created_by',
   ['AD-2026-0000'+(i+1),'Test Patient '+word,age,gender,'900000000'+(i+1),...rest,u[0]],true));
  const consent=await add('consents','patient_id,consent_given,recorded_by',[p[i],true,u[0]],true);
  s.push(await add('screenings','patient_id,health_worker_id,consent_id,status,screening_date',
   [p[i],u[0],consent,['SUBMITTED','REVIEWED','REFERRED','SUBMITTED'][i],new Date(Date.now()-[2,35,65,1][i]*86400000)],true));
 }
 for(const row of [[s[0],'TOBACCO_CHEWING',10,'Daily'],[s[0],'ALCOHOL',5,'Weekly'],[s[2],'GUTKHA',20,'Daily'],[s[2],'REVERSE_SMOKING',15,'Daily']])
  await add('screening_habits','screening_id,habit,duration_years,frequency',row);
 for(const row of [[s[0],'WHITE_PATCHES',4],[s[2],'PERSISTENT_ULCER',6],[s[2],'RESTRICTED_OPENING',8]])
  await add('screening_symptoms','screening_id,symptom,duration_weeks',row);
 for(const [i,impression,note] of [[1,'NORMAL','No visible lesion on clinical exam'],[2,'SUSPICIOUS','Non-healing ulcer on left buccal mucosa']])
  await add('clinical_reviews','screening_id,medical_officer_id,decision,clinical_impression,observations,signed_name,patient_id,reviewer_role',[s[i],u[1],'NO_AI_REVIEWED',impression,note,staff[1][0],p[i],'MEDICAL_OFFICER']);
 const hospital='District Hospital Sangareddy';
 const ref=await add('referrals','patient_id,screening_id,medical_officer_id,specialist_id,hospital_name,specialty,reason,priority,status,patient_release_status',
  [p[2],s[2],u[1],u[2],hospital,'Oral Medicine','Non-healing ulcer > 6 weeks','URGENT','ACCEPTED','UNDER_REVIEW'],true);
 await c.query("INSERT INTO public.appointments (referral_id,patient_id,specialist_id,hospital_name,appointment_date,appointment_time,mode,status) VALUES ($1,$2,$3,$4,CURRENT_DATE+3,'10:00','VIDEO','CONFIRMED')",[ref,p[2],u[2],hospital]);
 await add('investigations','patient_id,referral_id,investigation_type,status',[p[2],ref,'Incisional Biopsy','ADVISED']);
 for(const [task,note] of [['TRANSPORT','Arrange 108 transport to district hospital'],['REMINDER','Remind patient about video consultation']])
  await c.query('INSERT INTO public.navigation_tasks (patient_id,referral_id,navigator_id,task_type,due_date,notes) VALUES ($1,$2,$3,$4,CURRENT_DATE+2,$5)',[p[2],ref,u[3],task,note]);
}
async function apply(c,hashes) {
 await c.query('BEGIN');
 try {
  await c.query("SET LOCAL lock_timeout='5s'");
  await c.query('LOCK TABLE '+tables.map(t=>'public.'+t).join(',')+' IN SHARE ROW EXCLUSIVE MODE');
  await preflight(c);
  await insertDemo(c,hashes);
  for(const t of tables) {
   const {rows:[r]}=await c.query('SELECT count(*)::int AS n FROM public.'+t);
   check(r.n===counts[t],'Unexpected row count in '+t);
  }
  await c.query('COMMIT');
 } catch(e) {await c.query('ROLLBACK').catch(()=>{});throw e;}
}
async function main() {
 const write=process.argv[2]==='--apply';
 const {Client}=local('pg');
 let uri;
 const url=(await hidden('Paste Render External Database URL (hidden), then press Enter: ')).trim();
 try {uri=new URL(url);} catch {check(false,'Missing or invalid URL. Copy the full External Database URL.');}
 check(uri.username==='aarogya_user' && uri.password,'Expected the project database user and password in the URL.');
 check(['postgres:','postgresql:'].includes(uri.protocol)&&uri.hostname===host&&uri.pathname==='/'+db&&(!uri.port||uri.port==='5432'),'Expected the project Render External Database URL.');
 const connect=async()=>{
  const c=new Client({host,port:5432,user:decodeURIComponent(uri.username),password:decodeURIComponent(uri.password),database:db,ssl:{rejectUnauthorized:true},connectionTimeoutMillis:30000});
  await c.connect();return c;
 };
 const first=await connect();
 try {await preflight(first);} finally {await first.end();}
 console.log('CHECK OK: 14 migrations, 11 empty target tables.');
 if(!write) return;
 const hashes=await passwords();
 const c=await connect();
 try {await apply(c,hashes);} finally {await c.end();}
 console.log('DEMO SEED SUCCESSFUL: 5 staff, 4 patients, 4 screenings. SMS must remain disabled for demo numbers.');
}
if(require.main===module) main().catch(e=>{
 console.error(e.safe?e.message:'Setup failed. Check database before retrying. Code: '+(e.code||'UNKNOWN')+' Table: '+(e.table||'-')+' Constraint: '+(e.constraint||'-'));
 process.exitCode=1;
});
module.exports={apply,counts};
