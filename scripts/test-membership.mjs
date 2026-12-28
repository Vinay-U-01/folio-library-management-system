import {membershipChange} from '../lib/membership.mjs';
// Exercise the real, migrated SQLite database. Every test write is rolled back.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {change, snapshot, date} from '../lib/desk.mjs';
import {expiryDate,membershipStatus} from '../public/membership-rules.js';
import {fileURLToPath} from 'node:url';

const path=process.env.FOLIO_DB||fileURLToPath(new URL('../.sites-runtime/folio.sqlite',import.meta.url));
if(!existsSync(path))throw Error('Run the local server against the existing database first.');
const sqlite=new DatabaseSync(path);
sqlite.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
function prepare(query,params=[]){
  const sql=sqlite.prepare(query);
  return {bind:(...args)=>prepare(query,args),first:()=>sql.get(...params),all:()=>({results:sql.all(...params)}),run:()=>({meta:sql.run(...params)})};
}
const db={prepare,batch(statements){
  sqlite.exec('SAVEPOINT batch');
  try{const result=statements.map(s=>s.run());sqlite.exec('RELEASE batch');return result}
  catch(error){sqlite.exec('ROLLBACK TO batch; RELEASE batch');throw error}
}};
try{
  assert.equal(expiryDate('2024-01-31',1),'2024-02-29');
  assert.equal(expiryDate('2025-01-31',1),'2025-02-28');
  assert.equal(expiryDate('2024-02-29',12),'2025-02-28');
  assert.equal(membershipStatus('2026-12-08','2026-11-30',7),'Active');
  assert.equal(membershipStatus('2026-12-07','2026-11-30',7),'Expiring Soon');
  assert.equal(membershipStatus('2026-11-30','2026-11-30',0),'Expiring Soon');
  assert.equal(membershipStatus('2026-11-29','2026-11-30',7),'Expired');
  // All changes below are scoped to this transaction, including administrator setup.
  await snapshot(db);
  sqlite.exec("UPDATE library_settings SET adminHash=NULL WHERE library='legacy'");
  const settings={action:'membershipSettings',password:crypto.randomUUID(),warning:10,price1:'12.50',price3:'35',price6:'70',price12:'140'};
  await change(db,settings);
  await assert.rejects(change(db,{...settings,password:crypto.randomUUID()}),/Incorrect/);
  const today=date(), key=crypto.randomUUID().slice(0,8);
  function nextCode(){
    const last=prepare("SELECT max(n) AS n FROM (SELECT coalesce(number,id) AS n FROM members WHERE library='legacy' UNION ALL SELECT CAST(substr(code,5) AS INTEGER) FROM subscriptions WHERE library='legacy' AND upper(code) GLOB 'MEM-[0-9]*' AND substr(code,5) NOT GLOB '*[^0-9]*')").first();
    return 'MEM-'+String(Number(last.n)+1).padStart(3,'0');
  }
  async function registration(months,start=today){
    const p={action:'registerMembership',code:nextCode(),months,start,quotedFee:Number(settings['price'+months])*100,payment:'Paid',name:'Test '+months,email:key+months+'@example.invalid',mobile:String(9900000000+months),address:'Test address'};
    await assert.rejects(change(db,{...p,start:today,payment:'Pending'}),/fee/);
    await assert.rejects(change(db,{...p,start:today,payment:undefined}),/fee/);
    if(months===1){
      for(const mobile of ['123456789','12345678901','12345a7890']){
        await assert.rejects(change(db,{...p,mobile}),/exactly 10 digits/);
      }
      await assert.rejects(change(db,{...p,code:'MEM-000'}),/next sequential/);
      assert.equal(prepare('SELECT id FROM members WHERE email=?',[p.email]).first(),undefined);
      for(const [field,error] of Object.entries({name:/member name/,code:/member ID/,mobile:/mobile number/,email:/email/,address:/address/})){
        for(const value of [undefined,'','   '])await assert.rejects(change(db,{...p,[field]:value}),error);
      }

    }
    if(start===today)await change(db,p);
    else{
      await assert.rejects(change(db,p),/start today/);
      await membershipChange(db,p,start);
    }
    return (await snapshot(db)).membership.records.find(r=>r.email===p.email);
  }
  const [monthly,quarter,half,annual]=await (async()=>{const all=[];for(const months of [1,3,6,12])all.push(await registration(months,months===3?'2020-01-31':today));return all})();
  for(const s of [monthly,quarter,half,annual]){assert.equal(s.latest.payment,'Paid');assert.equal(s.latest.expiry,expiryDate(s.latest.start,s.latest.months));assert.equal(s.terms.length,1)}
  assert.match(monthly.code,/^MEM-\d{3,}$/);
  for(const [index,record] of [quarter,half,annual].entries()){
    assert.equal(record.code,'MEM-'+String(Number(monthly.code.slice(4))+index+1).padStart(3,'0'));
  }
  assert.equal(quarter.status,'Expired');
  await change(db,{action:'book',title:key,author:'Test',isbn:key,copies:1});
  const book=prepare('SELECT id FROM books WHERE isbn=?',[key]).first().id;
  await assert.rejects(change(db,{action:'issue',member:quarter.member,book}),/expired/);
  const daysLeft=(Date.parse(monthly.latest.expiry)-Date.parse(today))/86400000;
  await change(db,{...settings,warning:daysLeft});
  await assert.rejects(change(db,{action:'issue',member:monthly.member,book}),/expiring soon/);
  await change(db,{...settings,warning:daysLeft-1});
  await change(db,{action:'issue',member:monthly.member,book});
  const loan=prepare('SELECT id FROM loans WHERE book=?',[book]).first().id;
  const renewal={action:'renewMembership',subscription:monthly.id,months:6,payment:'Paid',quotedFee:7000,sequence:1};
  await change(db,{...settings,warning:daysLeft});
  await assert.rejects(change(db,{...renewal,payment:undefined}),/fee/);
  await assert.rejects(change(db,{...renewal,payment:'Pending',subscription:quarter.id}),/fee/);
  await assert.rejects(change(db,{action:'issue',member:quarter.member,book}),/expired/);
  await change(db,{action:'deleteMembership',subscription:quarter.id});
  await change(db,{action:'restoreMembership',subscription:quarter.id});
  await assert.rejects(change(db,{action:'issue',member:quarter.member,book}),/expired/);
  await change(db,renewal);
  await change(db,{action:'book',title:key+' renewed',author:'Test',isbn:key+'-2',copies:1});
  const secondBook=prepare('SELECT id FROM books WHERE isbn=?',[key+'-2']).first().id;
  await change(db,{action:'issue',member:monthly.member,book:secondBook});
  await assert.rejects(change(db,renewal),/changed/);
  await change(db,{...renewal,subscription:quarter.id,months:3,quotedFee:3500});
  await change(db,{...settings,price6:'99'});
  let data=(await snapshot(db)).membership;
  const first=data.records.find(r=>r.id===monthly.id),expired=data.records.find(r=>r.id===quarter.id);
  assert.equal(first.terms.length,2);assert.equal(first.current.months,1);assert.equal(first.latest.months,6);
  assert.equal(first.latest.start,monthly.latest.expiry);assert.equal(first.latest.previousExpiry,monthly.latest.expiry);
  assert.equal(first.latest.fee,7000);assert.equal(expired.latest.start,today);assert.equal(expired.latest.expiry,expiryDate(today,3));
  assert.equal(data.warning,10);
  await assert.rejects(change(db,{...renewal,subscription:half.id}),/price/);
  await change(db,{action:'editMembership',subscription:monthly.id,...{name:'Updated test',email:monthly.email,code:"MEM-000",mobile:monthly.mobile,address:'New address'}});
  assert.equal(prepare('SELECT code FROM subscriptions WHERE id=?',[monthly.id]).first().code,monthly.code);
  await change(db,{action:'deleteMembership',subscription:monthly.id});
  await assert.rejects(change(db,{action:'issue',member:monthly.member,book}),/inactive/);
  await change(db,{action:'return',loan});
  assert.equal(prepare('SELECT returned FROM loans WHERE id=?',[loan]).first().returned,today);
  assert.equal((await snapshot(db)).membership.records.find(r=>r.id===monthly.id).terms.length,2);
  const restore={action:'restoreMembership',subscription:monthly.id};
  await change(db,restore);
  await assert.rejects(change(db,restore),/already restored/);
  const restored=(await snapshot(db)).membership.records.find(r=>r.id===monthly.id);
  assert.equal(restored.archived,null);
  assert.equal(restored.member,monthly.member);
  assert.equal(restored.code,monthly.code);
  assert.deepEqual(restored.terms,first.terms);
  await change(db,{action:'issue',member:monthly.member,book});
  const duplicate={action:'registerMembership',code:nextCode(),months:1,quotedFee:1250,start:today,payment:'Paid',name:'Duplicate',email:key+'dup@example.invalid',mobile:half.mobile,address:'Test'};
  await assert.rejects(change(db,duplicate),/Duplicate/);
  assert.equal(prepare('SELECT id FROM members WHERE email=?',[duplicate.email]).first(),undefined);
  await change(db,{action:'member',name:'Legacy borrower',email:key+'legacy@example.invalid'});
  const legacy=prepare('SELECT id,email,number FROM members WHERE email=?',[key+'legacy@example.invalid']).first();
  await assert.rejects(change(db,{action:'issue',member:legacy.id,book}),/inactive/);
  await change(db,{...duplicate,code:'MEM-'+String(legacy.number).padStart(3,'0'),member:legacy.id,email:legacy.email,mobile:'9900000099'});
  assert.equal(prepare('SELECT member FROM subscriptions WHERE member=?',[legacy.id]).first().member,legacy.id);
  console.log('Passed all four plans, calendar boundaries, status windows, fees, admin protection, same- and changed-plan renewal, historical snapshots, stale submissions, editing, deletion, borrower linking, duplicate rollback, checkout eligibility and returns.');
}finally{sqlite.exec('ROLLBACK');sqlite.close()}
