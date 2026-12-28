import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {dailyReminders,checkReminders,testReminder,notificationActivity,advanceDelivery} from '../lib/notifications.mjs';

const dbFile=process.env.FOLIO_DB||fileURLToPath(new URL('../.sites-runtime/folio.sqlite',import.meta.url));
const sqlite=new DatabaseSync(dbFile);
function prepare(sql,params=[]){
  const stmt=sqlite.prepare(sql);
  return {bind:(...args)=>prepare(sql,args),first:()=>stmt.get(...params),all:()=>({results:stmt.all(...params)}),run:()=>({meta:stmt.run(...params)})};
}
const db={prepare,batch:stmts=>stmts.map(s=>s.run())};
const clock=new Date('2040-01-02T03:30:00Z'); // January 2 in India
const prefix=crypto.randomUUID();
sqlite.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
try{
  prepare('INSERT OR IGNORE INTO membership_plans(months) VALUES(1)').run();
  const members=[];
  for(const [i,expiry] of ['2040-01-04','2040-01-05','2040-01-01','2040-01-04','2040-01-04'].entries()){
    const email=prefix+i+'@example.invalid';
    const id=Number(prepare('INSERT INTO members(name,email,joined) VALUES(?,?,?)',['Demo '+i,email,'2039-12-01']).run().meta.lastInsertRowid);
    const sub=prefix+i;
    prepare('INSERT INTO subscriptions(id,member,code,mobile,address,registered,archived) VALUES(?,?,?,?,?,?,?)',[sub,id,sub,sub,'Test','2039-12-01',i===3?'2040-01-01':null]).run();
    const term=(seq,start,end)=>prepare("INSERT INTO membership_terms(subscription,sequence,months,recorded,start,expiry,fee,payment) VALUES(?,?,1,?,?,?,0,'Paid')",[sub,seq,start,start,end]).run();
    term(1,'2039-12-01',expiry);
    if(i===4)term(2,expiry,'2040-02-04');
    members.push(id);
  }
  const scheduled=new Date('2040-01-02T03:30:00Z');
  assert.equal(await dailyReminders(db,new Date(+scheduled-1)),false);
  assert.equal(await dailyReminders(db,scheduled),true);
  assert.equal(await dailyReminders(db,scheduled),false);
  assert.equal((await notificationActivity(db,scheduled)).lastAutomatic,scheduled.toISOString());
  await checkReminders(db,clock,true);
  const read=()=>prepare('SELECT * FROM email_activity WHERE member IN (?,?,?,?,?) ORDER BY id',members).all().results;
  assert.equal(read().length,1);assert.equal(read()[0].member,members[0]);assert.equal(read()[0].status,'Queued');
  await checkReminders(db,clock,true);await checkReminders(db,clock);assert.equal(read().length,1);
  const test=await testReminder(db,members[1],clock);
  assert.equal(test.generated,1);assert.equal((await testReminder(db,members[1],clock)).generated,0);
  const later=ms=>new Date(+clock+ms);
  await advanceDelivery(db,later(1600));assert.ok(read().every(r=>r.status==='Processing'));
  await advanceDelivery(db,later(3800));assert.ok(read().every(r=>r.status==='Sent'&&r.completed));
  const history=await notificationActivity(db,later(4000));
  const r=history.rows.find(r=>r.id===test.id);
  assert.equal(r.preview.subject,'Your Folio Membership Expires in 2 Days');assert.equal(r.preview.from,'Folio Library Notifications');
  assert.equal(r.preview.to,prefix+'1@example.invalid');assert.match(r.preview.body,/Demo 1/);assert.match(r.preview.body,/2040-01-04/);
  assert.equal(r.expiry,'2040-01-04');
  assert.equal(prepare('SELECT expiry FROM membership_terms WHERE subscription=?',[prefix+'1']).first().expiry,'2040-01-05');
  prepare('UPDATE members SET email=? WHERE id=?',['bad-address',members[2]]).run();
  const bad=await testReminder(db,members[2],clock);
  await advanceDelivery(db,later(1600));await advanceDelivery(db,later(3800));
  assert.equal(read().find(row=>row.id===bad.id).status,'Failed');
  console.log('Passed exact two-day eligibility, three-day exclusion, expired/archived/renewed exclusions, duplicate checks, daily fallback, test reminders, status transitions, failure, durable history and personalized preview.');
}finally{sqlite.exec('ROLLBACK');sqlite.close()}
