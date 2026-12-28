import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {dailyReminders} from '../lib/notifications.mjs';
import {api,date} from '../lib/desk.mjs';
import {passwordHash} from '../lib/owners.mjs';

const emulate=process.argv.includes('--d1');
let miniflare;
const sqlite=emulate?null:new DatabaseSync(process.env.FOLIO_DB||fileURLToPath(new URL('../.sites-runtime/folio.sqlite',import.meta.url)),{open:true});

function prepare(sql,args=[]){
  const stmt=sqlite.prepare(sql);
  return {bind:(...values)=>prepare(sql,values),first:()=>stmt.get(...args),
    all:()=>({results:stmt.all(...args)}),run:()=>/^SELECT\b/i.test(sql)?{results:stmt.all(...args)}:{meta:stmt.run(...args)}};
}
let db={prepare,batch(statements){
  sqlite.exec('SAVEPOINT owner_test');
  try{
    const results=statements.map(s=>s.run());
    sqlite.exec('RELEASE owner_test');
    return results;
  }catch(error){
    sqlite.exec('ROLLBACK TO owner_test; RELEASE owner_test');
    throw error;
  }
}};
const password='Aa1!'+crypto.randomUUID();
function client(){
  let cookie='',library='';
  return async (payload,status=200,identity=null)=>{
    const headers={'content-type':'application/json',cookie,'X-Folio-Library':library};
    const req=new Request('https://folio.test/api/desk',{headers,...(payload?{method:'POST',body:JSON.stringify(payload)}:{})});
    if(identity)req.headers.set('oai-authenticated-user-id',identity);
    const res=await api(req,db);
    const data=await res.json();
    assert.equal(res.status,status,data.error);
    if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
    if(data.owner)library=data.owner.library;
    return data;
  };
}
try{
  if(emulate){
    const {Miniflare}=await import('miniflare');
    const {readFileSync,readdirSync}=await import('node:fs');
    miniflare=new Miniflare({modules:true,script:'export default {fetch(){return new Response()}}',d1Databases:['DB'],d1Persist:false});
    db=await miniflare.getD1Database('DB');
    for(const name of readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort()){
      const statements=readFileSync('drizzle/'+name,'utf8').split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean);
      await db.batch(statements.map(s=>db.prepare(s)));
    }
  }else sqlite.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');

  const register={action:'register',name:'Owner',libraryName:'Library',address:'Test road',mobile:'9900000000',password,confirm:password};
  const a=client(),b=client(),legacy=client();
  await a(undefined,401);
  await a(undefined,401,'platform-user');
  await a({action:'book'},401);
  const email=crypto.randomUUID()+'@example.invalid';
  for(const mobile of ['123456789','12345678901','12345a7890',1234567890]){
    assert.match((await a({...register,email,mobile},400)).error,/10-digit mobile/);
  }
  for(const invalidEmail of ['owner.example.com','owner@@example.com','owner@']){
    assert.match((await a({...register,email:invalidEmail},400)).error,/valid email/);
  }
  for(const [candidate,error] of [
    ['Aa1!xyz',/8 characters/],['aa1!xyzz',/uppercase/],['AA1!XYZZ',/lowercase/],
    ['AaB!xyzz',/number/],['Aa12xyzz',/special character/],['Aa12xyz ',/special character/]
  ]){
    assert.match((await a({...register,email,password:candidate,confirm:candidate},400)).error,error);
  }
  const minimum='Aa1!xyzz';
  assert.match((await a({...register,email,password:minimum,confirm:'Aa1!xyzZ'},400)).error,/must match/);
  await client()({...register,email:'min'+email,password:minimum,confirm:minimum});
  const {recovery}=await a({...register,email});
  await b({...register,email},400);
  await b({...register,email:'b'+email});
  const book={action:'book',title:'Test',author:'Author',isbn:'1234567890',copies:2};
  const member={action:'registerMembership',name:'Member',code:'MEM-001',mobile:'9900000001',address:'Test',email:'member@example.invalid',months:1,start:date(),quotedFee:19900,payment:'Paid'};
  for(const call of [a,b]){
    const initial=await call();
    assert.equal(initial.books.length+initial.members.length+initial.loans.length+initial.membership.records.length+initial.notifications.rows.length,0);
    await call(book);
    await call(member);
  }
  const first=await a(),second=await b();
  assert.notEqual(first.owner.library,second.owner.library);
  assert.equal(first.members[0].localNumber,1);
  const id=first.books[0].id,borrower=first.members[0].id;
  await a({action:'issue',member:borrower,book:id});
  const loan=(await a()).loans[0].id;
  await b({action:'return',loan},400);
  await b({action:'issue',member:second.members[0].id,book:id},400);
  await b({action:'deleteBook',book:id},400);
  await b({...book,action:'editBook',book:id},400);
  await b({action:'testReminder',member:borrower},400);
  for(const action of ['editMembership','renewMembership','deleteMembership']){
    await b({action,subscription:first.membership.records[0].id},400);
  }
  await a({action:'testReminder',member:borrower});
  await a({action:'membershipSettings',warning:12,password,price1:'45',price3:'50',price6:'100',price12:'120'});
  const result=await b();
  assert.equal(result.membership.warning,7);
  assert.equal(result.membership.plans[0].fee,19900);
  assert.equal(result.notifications.rows.length+result.loans.length,0);
  assert.equal((await a()).notifications.rows.length,1);
  await a({action:'return',loan});
  const subscription=first.membership.records[0].id;
  const renewal={action:'renewMembership',subscription,months:1,quotedFee:4500,sequence:1};
  await a({...renewal,payment:'Pending'},400);
  await a({...renewal,payment:'Paid'});
  await a({action:'deleteMembership',subscription});
  await b({action:'restoreMembership',subscription},400);
  await a({action:'restoreMembership',subscription});
  assert.equal((await a()).membership.records[0].terms.length,2);
  const atNine=new Date('2041-01-02T03:30:00Z');
  assert.equal(await dailyReminders(db,atNine),true);
  assert.equal(await dailyReminders(db,atNine),false);
  // Simulate an account created when Folio also required an external sign-in.
  await db.prepare('UPDATE owners SET identity=? WHERE email=?').bind('previous-platform-user',email).run();
  await a({action:'logout'});
  await a(undefined,401);
  await a({action:'login',email,password:'incorrect'},400);
  await a({action:'login',email,password});
  assert.equal((await a()).books.length,1);
  assert.equal((await a(undefined,200,'another-site-user')).owner.library,first.owner.library);
  await client()(undefined,401,'previous-platform-user');
  const reset=client(),next='Bb2#'+crypto.randomUUID();
  const resetPayload={action:'resetPassword',email,recovery,password:next,confirm:next};
  await reset({...resetPayload,password:'aaaaaaaa',confirm:'aaaaaaaa'},400);
  await reset(resetPayload);
  await a(undefined,401);
  await reset(resetPayload,400);
  await a({action:'login',email,password:next});
  const currentPassword=next;
  const profile={action:'updateProfile',currentPassword,email,name:'Test librarian',mobile:'1234567890',address:'New address',libraryName:'Updated library'};
  await a({...profile,currentPassword:'wrong'},400);
  await a({...profile,email:'b'+email},400);
  await a(profile);
  assert.equal((await a()).owner.address,profile.address);
  assert.equal((await b()).owner.libraryName,register.libraryName);
  const newPassword='Z!7a'+crypto.randomUUID();
  await a({action:'changePassword',currentPassword,password:newPassword,confirm:'bad'},400);
  await a({action:'changePassword',currentPassword,password:newPassword,confirm:newPassword});
  await reset(undefined,401);
  await client()({action:'login',email,password:currentPassword},400);
  await client()({action:'login',email,password:newPassword});
  const rule={action:'borrowingRules',loanDays:21,dailyFine:'7.50'};
  await a({...rule,loanDays:0},400);
  await a({...rule,dailyFine:'-1'},400);
  await a(rule);
  assert.deepEqual((await b()).rules,{loanDays:14,dailyFine:500});
  assert.equal((await a()).loans[0].dailyFine,500);
  await a({action:'issue',book:id,member:borrower,loanDays:14,dailyFine:500},400);
  await a({action:'issue',book:id,member:borrower,loanDays:21,dailyFine:750});
  const overdue=(await a()).loans[0];
  assert.equal(overdue.due,date(21));
  await db.prepare('UPDATE loans SET issued=?,due=? WHERE id=?').bind(date(-25),date(-4),overdue.id).run();
  await a({action:'return',loan:overdue.id});
  assert.equal((await a()).loans[0].balance,3000);
  const payment={action:'finePayment',kind:'Paid',loan:overdue.id,amount:'10.25',balance:3000};
  await b(payment,400);
  await a({...payment,amount:31},400);
  await a(payment);
  await a(payment,400);
  await a({...payment,balance:1975,kind:'Waived',amount:19.75},400);
  await a({...payment,balance:1975,kind:'Waived',amount:19.75,note:'Exception'});
  const settled=(await a()).loans[0];
  assert.equal(settled.balance,0);
  assert.equal(settled.payments.length,2);
  const term=(await a()).membership.records[0].terms[0];
  assert.equal(term.paidOn,date());
  await db.prepare("UPDATE membership_terms SET payment='Pending',paidOn=NULL WHERE id=?").bind(term.id).run();
  const confirm={action:'membershipPayment',subscription,term:term.id,quotedFee:term.fee,payment:'Paid'};
  await b(confirm,400);
  await a(confirm);
  await a(confirm,400);
  assert.equal((await a()).membership.records[0].terms[0].paidOn,date());
  await a({...book,isbn:'backup-test'});
  const file=await a({action:'backup',currentPassword:newPassword});
  assert.equal(file.data.books.length,2);
  assert.equal(file.data.fine_payments.length,2);
  assert.ok(!/passwordHash|backupKey|adminHash|recoveryHash/.test(JSON.stringify(file)));
  const restore={action:'restoreBackup',currentPassword:newPassword,file};
  await b({...restore,currentPassword:password},400);
  await a({...restore,file:{...file,data:{...file.data,books:[]}}},400);
  await a({action:'deleteBook',book:file.data.books.find(book=>book.isbn==='backup-test').id});
  await a({...rule,loanDays:15});
  const conflict=await client();
  await conflict({...register,email:'conflict'+email});
  await conflict();
  await conflict({...book,isbn:'reuse-deleted-id'});
  // A reused book ID must never attach backup records to another library.
  await a(restore,400);
  assert.equal((await a()).books.length,1);
  await conflict({action:'deleteBook',book:(await conflict()).books[0].id});
  assert.equal((await a(restore)).restored,1);
  assert.equal((await a()).rules.loanDays,15);
  assert.equal((await a({...restore,settings:true})).restored,0);
  assert.equal((await a()).rules.loanDays,21);
  assert.equal((await a()).loans[0].payments.length,2);
  assert.equal((await a()).books.length,2);
  console.log('Passed settings, password rotation, fine ledger, receipt payment, signed restore, isolation and idempotency.');
  const desk=client();
  await desk({...register,email:'queue'+email});
  await desk();
  await desk({...book,copies:1});
  for(let i=1;i<=3;i++)await desk({...member,code:'MEM-00'+i,mobile:'999999999'+i,email:'q'+i+email});
  const sample=await desk(),title=sample.books[0].id,[one,two,three]=sample.members.map(m=>m.id);
  const issue=(member,action='issue')=>({action,book:title,member});
  await desk(issue(two,'reserve'),400);
  await desk(issue(one));
  const open=(await desk()).loans[0];
  const extend={action:'renewLoan',loan:open.id,due:open.due,loanDays:14};
  await b(extend,400);
  await desk(extend);
  await desk(extend,400);
  const renewed=await desk();
  assert.equal(renewed.loans[0].due,date(28));
  assert.equal(renewed.renewals.length,1);
  await desk(issue(one,'reserve'),400);
  await desk(issue(two,'reserve'));
  await desk(issue(two,'reserve'),400);
  await desk(issue(three,'reserve'));
  await desk({...extend,due:date(28)},400);
  const queue=(await desk()).reservations;
  assert.equal(queue.length,2);
  await b({action:'cancelReservation',reservation:queue[0].id},400);
  await desk({action:'return',loan:open.id});
  await desk(issue(three),400);
  await desk(issue(one),400);
  await desk(issue(two));
  const picked=await desk();
  assert.equal(picked.reservations[0].fulfilledLoan,picked.loans[0].id);
  await desk({action:'cancelReservation',reservation:queue[1].id});
  await desk({action:'cancelReservation',reservation:queue[1].id},400);
  const pickedLoan=picked.loans[0];
  await db.prepare('UPDATE loans SET issued=?,due=? WHERE id=?').bind(date(-15),date(-1),pickedLoan.id).run();
  await desk({...extend,loan:pickedLoan.id,due:date(-1)},400);
  assert.equal((await desk()).loans[0].fine,500);
  await desk({...extend,loan:open.id,due:date(28)},400);
  await desk({action:'borrowingRules',loanDays:7,dailyFine:'1.25'});
  await desk({...book,copies:2,isbn:'second-sample'});
  const another=(await desk()).books.find(b=>b.isbn==='second-sample');
  await desk({action:'issue',member:one,book:another.id});
  const recent=(await desk()).loans[0];
  await desk({action:'renewLoan',loan:recent.id,due:recent.due,loanDays:7});
  const after=(await desk()).loans[0];
  assert.equal(after.due,date(14));
  assert.equal(after.dailyFine,125);
  const log=await desk({action:'activity',search:'loan renewed'});
  assert.equal(log.rows.length,2);
  assert.equal((await b({action:'activity',search:'loan renewed'})).rows.length,0);
  const archive=await desk({action:'backup',currentPassword:password});
  assert.equal(archive.data.reservations.length,2);
  assert.equal(archive.data.loan_renewals.length,2);
  assert.ok(!JSON.stringify(archive.data.activity_log).includes(password));
  assert.equal((await desk({action:'restoreBackup',file:archive,currentPassword:password})).restored,0);
  console.log('Passed queue order, checkout priority, cancellation, renewal, history, scoped logs and backup.');
  const claim=crypto.randomUUID();
  await db.prepare('INSERT OR REPLACE INTO membership_settings(id,adminHash) VALUES(1,?)').bind(await passwordHash(claim)).run();
  const old={...register,email:'old'+email};
  await legacy({...old,claim:'incorrect'},400);
  await legacy({...old,claim});
  assert.equal((await legacy()).members.length,(await db.prepare("SELECT count(*) AS n FROM members WHERE library='legacy'").first()).n);
  await client()({...old,email:'other'+email,claim},400);
  console.log('Passed owner registration, recovery, logout, session revocation, library linking, duplicate identifiers, circulation, pricing, membership and notification isolation.');
}finally{
  if(miniflare)await miniflare.dispose();
  if(sqlite){sqlite.exec('ROLLBACK');sqlite.close()}
}
