import {verifyOwner} from './owners.mjs';

// Explicit fields exclude credentials, sessions, passphrases and delivery scheduler state.
// Parent tables precede dependents. All table/column names come from this allowlist.
const tables=[
  ['books','id,title,author,isbn,copies,library','library=?'],
  ['members','id,name,email,joined,library,number','library=?'],
  ['subscriptions','id,member,code,mobile,address,registered,archived,library','library=?'],
  ['membership_terms','id,subscription,sequence,months,recorded,start,expiry,previousExpiry,fee,payment,paidOn',
    'subscription IN (SELECT id FROM subscriptions WHERE library=?)'],
  ['loans','id,book,member,issued,due,returned,sent,dailyFine','book IN (SELECT id FROM books WHERE library=?)'],
  ['fine_payments','id,loan,amount,kind,note,recorded','loan IN (SELECT l.id FROM loans l JOIN books b ON b.id=l.book WHERE b.library=?)'],
  ['reservations','id,library,book,member,requested,closed,fulfilledLoan','library=?'],
  ['loan_renewals','id,loan,recorded,previousDue,newDue','loan IN (SELECT l.id FROM loans l JOIN books b ON b.id=l.book WHERE b.library=?)'],
  ['activity_log','id,library,recorded,actor,action,detail','library=?'],
  ['email_activity','id,member,cycle,kind,name,email,expiry,generated,processing,completed,status,reason',
    'member IN (SELECT id FROM members WHERE library=?)']
];
const encoder=new TextEncoder();
const bytes=value=>encoder.encode(JSON.stringify(value));
async function signingKey(db,library,create){
  if(create)await db.prepare('UPDATE library_settings SET backupKey=? WHERE library=? AND backupKey IS NULL')
    .bind(crypto.randomUUID()+crypto.randomUUID(),library).run();
  const row=await db.prepare('SELECT backupKey FROM library_settings WHERE library=?').bind(library).first();
  if(!row?.backupKey)throw Error('This library has no matching backup key.');
  return crypto.subtle.importKey('raw',encoder.encode(row.backupKey),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}

export async function libraryBackup(db,library,p){
  await verifyOwner(db,library,p.currentPassword);
  const key=await signingKey(db,library,true);
  const data={version:1,library,created:new Date().toISOString()};
  // One transactional read batch keeps related tables consistent on D1 and SQLite.
  const [settings,prices,...rows]=await db.batch([
    db.prepare('SELECT warning,loanDays,dailyFine FROM library_settings WHERE library=?').bind(library),
    db.prepare('SELECT months,fee FROM library_prices WHERE library=?').bind(library),
    ...tables.map(([table,columns,scope])=>db.prepare('SELECT '+columns+' FROM '+table+' WHERE '+scope+' ORDER BY id').bind(library))
  ]);
  data.settings=settings.results[0];
  data.prices=prices.results;
  tables.forEach(([name],i)=>{data[name]=rows[i].results});
  const signature=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,bytes(data))));
  const file={data,signature};
  if(bytes(file).length>15*1024*1024)throw Error('Backup exceeds the 15 MB restore limit.');
  return file;
}

export async function restoreLibrary(db,library,p){
  await verifyOwner(db,library,p.currentPassword);
  const {data,signature}=p.file||{};
  if(data?.version!==1||data.library!==library||!Array.isArray(signature)||signature.length!==32||
    !await crypto.subtle.verify('HMAC',await signingKey(db,library,false),new Uint8Array(signature),bytes(data)))
    throw Error('Select an unmodified Folio backup from this library.');
  const steps=[];
  for(const [table,columns,scope] of tables){
    if(!data[table])continue; // Earlier signed backups predate reservations and logs.
    const names=columns.split(',');
    // Skip surviving rows in this library only. A colliding ID in another library
    // causes the whole batch to roll back rather than attaching to a foreign row.
    const values=names.map(name=>"json_extract(j.value,'$."+name+"')").join(',');
    const insert='INSERT INTO '+table+' ('+columns+') SELECT '+values+
      ' FROM json_each(?) j WHERE NOT EXISTS (SELECT 1 FROM '+table+
      " WHERE id=json_extract(j.value,'$.id') AND "+scope+')';
    for(let i=0;i<data[table].length;i+=100){
      steps.push(db.prepare(insert).bind(JSON.stringify(data[table].slice(i,i+100)),library));
    }
  }
  const inserts=steps.length;
  if(p.settings===true){
    const {warning,loanDays,dailyFine}=data.settings;
    steps.push(db.prepare('UPDATE library_settings SET warning=?,loanDays=?,dailyFine=? WHERE library=?')
      .bind(warning,loanDays,dailyFine,library));
    for(const {months,fee} of data.prices)steps.push(db.prepare('UPDATE library_prices SET fee=? WHERE library=? AND months=?').bind(fee,library,months));
  }
  if(!steps.length)return {restored:0};
  try{
    const result=await db.batch(steps);
    return {restored:result.slice(0,inserts).reduce((n,r)=>n+r.meta.changes,0)};
  }catch{
    throw Error('Restore could not finish. Check for conflicting IDs or duplicate records. No changes were saved.');
  }
}
