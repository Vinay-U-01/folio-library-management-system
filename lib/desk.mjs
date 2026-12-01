import {membershipData,membershipChange} from './membership.mjs';
const books=[
['The Midnight Library','Matt Haig','9780525559474',5],['Atomic Habits','James Clear','9780735211292',6],['The Psychology of Money','Morgan Housel','9780857197689',4],['The Alchemist','Paulo Coelho','9780061122415',5],['Sapiens','Yuval Noah Harari','9780062315007',3],['Pride and Prejudice','Jane Austen','9780141439518',4],['The Hobbit','J. R. R. Tolkien','9780547928227',3],['Dune','Frank Herbert','9780441172719',4]];
const names=['Aanya Sharma','Arjun Patel','Maya Rao','Kabir Shah','Isha Mehta','Neil Verma'];
const day=86400000;
export function date(offset=0){return new Date(Date.now()+19800000+offset*day).toISOString().slice(0,10)}
export async function initialize(db){
 if((await db.prepare('SELECT id FROM books LIMIT 1').first()))return;
 const statements=books.map((b,i)=>db.prepare('INSERT OR IGNORE INTO books VALUES(?,?,?,?,?)').bind(i+1,...b));
 for(const [i,n] of names.entries())statements.push(db.prepare('INSERT OR IGNORE INTO members VALUES(?,?,?,?)').bind(i+1,n,'reader'+(i+1)+'@example.invalid',date(-45-i)));
 for(const [i,age] of [2,13,17,5,14,20].entries())statements.push(db.prepare('INSERT OR IGNORE INTO loans VALUES(?,?,?,?,?,?,NULL)').bind(6-i,i+1,i+1,date(-age),date(14-age),i===3?date(-1):null));
 await db.batch(statements);
}
const loanSql='SELECT l.*, b.title,b.author,m.name,m.email FROM loans l JOIN books b ON b.id=l.book JOIN members m ON m.id=l.member ORDER BY l.id DESC';
export async function snapshot(db){
 await initialize(db);
 const [books,members,loans]=await Promise.all([
 'SELECT b.*, b.copies-(SELECT count(*) FROM loans l WHERE l.book=b.id AND returned IS NULL) available FROM books b ORDER BY title',
 'SELECT * FROM members ORDER BY name',loanSql].map(async sql=>(await db.prepare(sql).all()).results));
 const today=date();
 return {books,members,loans,today,membership:await membershipData(db,today)};
}
export async function change(db,p){
 await initialize(db);
 if(['registerMembership','renewMembership','editMembership','deleteMembership','membershipSettings'].includes(p.action))return membershipChange(db,p,date());
 const str=k=>{if(typeof p[k]!=='string'||!p[k].trim()||p[k].trim().length>200)throw Error('Enter a valid '+k);return p[k].trim()};
 const id=k=>{const n=Number(p[k]);if(!Number.isSafeInteger(n)||n<1)throw Error('Choose a valid '+k);return n};
 let q;
 let unavailable='The selected loan or copy is unavailable, or this member already holds a copy.';
 if(p.action==='book'||p.action==='editBook'){
   const fields=[str('title'),str('author'),str('isbn'),id('copies')];
   if(p.action==='book'){
     q=db.prepare('INSERT INTO books(title,author,isbn,copies) VALUES(?,?,?,?)').bind(...fields);
   }else{
     unavailable='The book was removed or its copy count is below the number of open loans.';
     q=db.prepare('UPDATE books SET title=?, author=?, isbn=?, copies=? WHERE id=? AND ? >= (SELECT count(*) FROM loans WHERE book=books.id AND returned IS NULL)').bind(...fields,id('book'),fields[3]);
   }
 }
 else if(p.action==='deleteBook'){
   unavailable='This book is missing or has loan history. Books with loan history must be retained.';
   q=db.prepare('DELETE FROM books WHERE id=? AND NOT EXISTS (SELECT 1 FROM loans WHERE book=books.id)').bind(id('book'));
 }
 else if(p.action==='member'){const email=str('email').toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Enter a valid email address');q=db.prepare('INSERT INTO members(name,email,joined) VALUES(?,?,?)').bind(str('name'),email,date())}
 else if(p.action==='issue'){
   const memberId=id('member'), today=date();
   const eligibility=`SELECT 1 FROM subscriptions s JOIN membership_settings cfg ON cfg.id=1
     WHERE s.member=? AND s.archived IS NULL
       AND EXISTS(SELECT 1 FROM membership_terms t WHERE t.subscription=s.id AND ? BETWEEN t.start AND t.expiry)
       AND (SELECT expiry FROM membership_terms WHERE subscription=s.id ORDER BY sequence DESC LIMIT 1)
           > date(?, '+' || cfg.warning || ' days')`;
   if(!await db.prepare(eligibility).bind(memberId,today,today).first()){
     throw Error('Membership is inactive, expired, or expiring soon. Enroll or renew in Members before issuing a book.');
   }
   q=db.prepare('INSERT INTO loans(book,member,issued,due) SELECT b.id,m.id,?,? FROM books b JOIN members m ON m.id=? WHERE b.id=? AND b.copies>(SELECT count(*) FROM loans WHERE book=b.id AND returned IS NULL) AND NOT EXISTS(SELECT 1 FROM loans WHERE book=b.id AND member=m.id AND returned IS NULL) AND EXISTS('+eligibility+')').bind(today,date(14),memberId,id('book'),memberId,today,today);
 }
 else if(p.action==='return'){q=db.prepare('UPDATE loans SET returned=? WHERE id=? AND returned IS NULL').bind(date(),id('loan'))}
 else throw Error('Unknown operation');
 try {const r=await q.run();if(!r.meta.changes)throw Error(unavailable)}
 catch(e){if(String(e).includes('UNIQUE'))throw Error('That ISBN or email already exists.');throw e}
}
export async function reminders(db,env){
 if(!env.RESEND_API_KEY||!env.LIBRARY_FROM)return;
 const {results}=await db.prepare("SELECT l.id,l.due,b.title,m.name,m.email FROM loans l JOIN books b ON b.id=l.book JOIN members m ON m.id=l.member WHERE returned IS NULL AND sent IS NULL AND due BETWEEN ? AND ? AND email NOT LIKE '%@example.invalid'").bind(date(),date(2)).all();
 for(const l of results){const res=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'folio-loan-'+l.id},body:JSON.stringify({from:env.LIBRARY_FROM,to:[l.email],subject:'Library reminder: '+l.title,text:'Hello '+l.name+', your copy of '+l.title+' is due on '+l.due+'. Please return it by that date to avoid overdue fines.'})});if(res.ok)await db.prepare('UPDATE loans SET sent=? WHERE id=?').bind(date(),l.id).run();else console.error('Reminder delivery failed',res.status)}
}
export async function api(req,db,env){try{if(req.method==='GET')return Response.json({...await snapshot(db),mailReady:Boolean(env.RESEND_API_KEY&&env.LIBRARY_FROM)},{headers:{'Cache-Control':'no-store'}});if(req.method!=='POST')return new Response(null,{status:405});if(!req.headers.get('content-type')?.startsWith('application/json')||(req.headers.get('origin')&&req.headers.get('origin')!==new URL(req.url).origin))return new Response(null,{status:403});await change(db,await req.json());return Response.json({ok:true})}catch(e){return Response.json({error:e.message},{status:400})}}
