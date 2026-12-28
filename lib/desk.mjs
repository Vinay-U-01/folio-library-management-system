import {circulation} from './circulation.mjs';
import {activity,logStatement} from './activity.mjs';
import {libraryBackup,restoreLibrary} from './backup.mjs';
import {account,currentOwner,editOwner} from './owners.mjs';
import {checkReminders,testReminder,notificationActivity} from './notifications.mjs';
import {membershipData,membershipChange} from './membership.mjs';
const day=86400000;
export function date(offset=0){return new Date(Date.now()+19800000+offset*day).toISOString().slice(0,10)}
const loanSql='SELECT l.*, b.title,b.author,m.name,m.email FROM loans l JOIN books b ON b.id=l.book JOIN members m ON m.id=l.member WHERE b.library=? AND m.library=b.library ORDER BY l.id DESC';
export async function snapshot(db,library='legacy'){
 const [books,members,loans]=await Promise.all([
 'SELECT b.*, b.copies-(SELECT count(*) FROM loans l WHERE l.book=b.id AND returned IS NULL) available FROM books b WHERE b.library=? ORDER BY title',
 'SELECT *,coalesce(number,id) AS localNumber FROM members WHERE library=? ORDER BY name',loanSql].map(async sql=>(await db.prepare(sql).bind(library).all()).results));
 const today=date();
 const membership=await membershipData(db,today,library);
 const rules=await db.prepare('SELECT loanDays,dailyFine FROM library_settings WHERE library=?').bind(library).first();
 const payments=(await db.prepare('SELECT f.* FROM fine_payments f JOIN loans l ON f.loan=l.id JOIN books b ON b.id=l.book WHERE b.library=? ORDER BY f.id').bind(library).all()).results;
 const ledger=new Map(loans.map(l=>[l.id,[]]));
 for(const payment of payments)ledger.get(payment.loan)?.push(payment);
 for(const l of loans){
   l.payments=ledger.get(l.id);
   l.fine=Math.max(0,(Date.parse(l.returned||today)-Date.parse(l.due))/day)*l.dailyFine;
   l.balance=l.fine-l.payments.reduce((sum,x)=>sum+x.amount,0);
 }
 const reservations=(await db.prepare('SELECT * FROM reservations WHERE library=? ORDER BY id').bind(library).all()).results;
 const renewals=(await db.prepare('SELECT r.* FROM loan_renewals r JOIN loans l ON l.id=r.loan JOIN books b ON b.id=l.book WHERE b.library=? ORDER BY r.recorded').bind(library).all()).results;
 return {books,members,loans,today,membership,rules,reservations,renewals};
}
export async function change(db,p,library='legacy'){
 if(['registerMembership','membershipPayment','renewMembership','editMembership','deleteMembership','restoreMembership','membershipSettings'].includes(p.action))return membershipChange(db,p,date(),library);
 const str=k=>{if(typeof p[k]!=='string'||!p[k].trim()||p[k].trim().length>200)throw Error('Enter a valid '+k);return p[k].trim()};
 const id=k=>{const n=Number(p[k]);if(!Number.isSafeInteger(n)||n<1)throw Error('Choose a valid '+k);return n};
 let q;
 let unavailable='The selected loan or copy is unavailable, or this member already holds a copy.';
 const paise=value=>{
   if(!/^\d{1,9}(\.\d{1,2})?$/.test(String(value)))throw Error('Enter a valid rupee amount with up to two decimals.');
   return Math.round(Number(value)*100);
 };
 if(p.action==='borrowingRules'){
   const days=id('loanDays'),rate=paise(p.dailyFine);
   if(days>365||rate>1000000)throw Error('Use 1–365 days and a daily rate up to ₹10,000.');
   unavailable='Reload your library settings.';
   q=db.prepare('UPDATE library_settings SET loanDays=?,dailyFine=? WHERE library=?').bind(days,rate,library);
 }
 else if(p.action==='finePayment'){
   const amount=paise(p.amount),kind=p.kind,today=date();
   if(!amount||!['Paid','Waived'].includes(kind))throw Error('Choose payment or waiver and a positive amount.');
   const note=kind==='Waived'||p.note?str('note'):'';
   unavailable='The outstanding fine changed. Refresh before recording this payment.';
   // Compare and settle in one statement, including concurrent partial payments.
   q=db.prepare(`INSERT INTO fine_payments(loan,amount,kind,note,recorded)
     SELECT id,?,?,?,? FROM (
       SELECT l.id,max(0,CAST(julianday(coalesce(l.returned,?))-julianday(l.due) AS INTEGER))*l.dailyFine
        - coalesce((SELECT sum(amount) FROM fine_payments WHERE loan=l.id),0) AS balance
       FROM loans l JOIN books b ON l.book=b.id JOIN members m ON m.id=l.member
       WHERE l.id=? AND b.library=? AND m.library=b.library
     ) WHERE balance=? AND balance>=?`).bind(amount,kind,note,today,today,id('loan'),library,id('balance'),amount);
 }
 else if(p.action==='book'||p.action==='editBook'){
   const fields=[str('title'),str('author'),str('isbn'),id('copies')];
   if(p.action==='book'){
     q=db.prepare('INSERT INTO books(title,author,isbn,copies,library) VALUES(?,?,?,?,?)').bind(...fields,library);
   }else{
     unavailable='The book was removed or its copy count is below the number of open loans.';
     q=db.prepare('UPDATE books SET title=?, author=?, isbn=?, copies=? WHERE library=? AND id=? AND ? >= (SELECT count(*) FROM loans WHERE book=books.id AND returned IS NULL)').bind(...fields,library,id('book'),fields[3]);
   }
 }
 else if(p.action==='deleteBook'){
   unavailable='This title is missing or must be retained for its loan or reservation history.';
   q=db.prepare('DELETE FROM books WHERE library=? AND id=? AND NOT EXISTS (SELECT 1 FROM loans WHERE book=books.id) AND NOT EXISTS(SELECT 1 FROM reservations WHERE book=books.id)').bind(library,id('book'));
 }
 else if(p.action==='member'){const email=str('email').toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Enter a valid email address');q=db.prepare('INSERT INTO members(name,email,joined,library,number) SELECT ?,?,?,?,coalesce(max(coalesce(number,id)),0)+1 FROM members WHERE library=?').bind(str('name'),email,date(),library,library)}
 else if(['issue','reserve','renewLoan','cancelReservation'].includes(p.action))return circulation(db,p,library,date());
 else if(p.action==='return'){q=db.prepare('UPDATE loans SET returned=? WHERE id=? AND returned IS NULL AND member IN (SELECT id FROM members WHERE library=?)').bind(date(),id('loan'),library)}
 else throw Error('Unknown operation');
 try {const r=await q.run();if(!r.meta.changes)throw Error(unavailable)}
 catch(e){if(String(e).includes('UNIQUE'))throw Error('That ISBN or email already exists.');throw e}
}
export async function api(req,db,setupKey=null){
  const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
  try{
    const post=req.method==='POST';
    if(!post&&req.method!=='GET')return json({},405);
    if(post&&(!req.headers.get('content-type')?.startsWith('application/json')||
      (req.headers.get('origin')&&req.headers.get('origin')!==new URL(req.url).origin)))return json({},403);
    const p=post?await req.json():{};
    if(post&&['register','login','logout','resetPassword'].includes(p.action))return await account(req,db,p,setupKey);
    const owner=await currentOwner(req,db);
    if(!owner)return json({error:'Please log in to your library.'},401);
    const {library}=owner;
    if(!post)return json({owner,...await snapshot(db,library),notifications:await notificationActivity(db,new Date(),library)});
    if(req.headers.get('X-Folio-Library')!==library)return json({error:'Your library session changed. Reload the page.'},409);
    if(p.action==='activity')return json(await activity(db,library,p));
    let result={ok:true};
    if(p.action==='updateProfile'||p.action==='changePassword')await editOwner(req,db,library,p);
    else if(p.action==='backup')result=await libraryBackup(db,library,p);
    else if(p.action==='restoreBackup')result=await restoreLibrary(db,library,p);
    else if(p.action==='checkReminders')result={generated:await checkReminders(db,new Date(),true,library)};
    else if(p.action==='testReminder')result=await testReminder(db,p.member,new Date(),library);
    else await change(db,p,library);
    // The business transaction already committed. Never invite a duplicate payment on a log failure.
    try{await logStatement(db,library,p).run()}catch{console.error('Folio activity recording failed',p.action)}
    return json(result);
  }catch(e){
    if(/D1_ERROR|SQLITE|constraint failed|no such table/i.test(String(e)))return json({error:'Could not save or load the library. Please try again.'},500);
    return json({error:e.message},400);
  }
}
