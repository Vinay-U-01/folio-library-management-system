const dayMs=86400000;
export const localDay=now=>new Date(now.getTime()+19800000).toISOString().slice(0,10);
const isoBefore=(now,ms)=>new Date(now.getTime()-ms).toISOString();
const subject='Your Folio Membership Expires in 2 Days';

export function preview(row){
  return {from:'Folio Library Notifications',to:row.email,subject,
    body:'Dear '+row.name+',\n\nYour Folio library membership expires on '+row.expiry+', in two days. Please renew before expiry to keep borrowing books.\n\nTo renew, contact the library desk with your member ID. A librarian can help you choose a plan and confirm your new expiry date.\n\nThank you,\nFolio Library Notifications'};
}

export async function checkReminders(db,now=new Date(),manual=false){
  const today=localDay(now);
  if(!manual&&await db.prepare('SELECT day FROM email_checks WHERE day=?').bind(today).first())return 0;
  const insert=db.prepare(`INSERT INTO email_activity(member,cycle,kind,name,email,expiry,generated)
    SELECT m.id,'membership/'||s.id||'/'||t.expiry,'Membership',m.name,m.email,t.expiry,?
    FROM subscriptions s JOIN members m ON m.id=s.member JOIN membership_terms t ON t.subscription=s.id
    WHERE s.archived IS NULL AND t.sequence=(SELECT MAX(sequence) FROM membership_terms WHERE subscription=s.id)
    AND t.expiry=date(?,'+2 days') AND EXISTS(SELECT 1 FROM membership_terms c WHERE c.subscription=s.id AND ? BETWEEN c.start AND c.expiry)
    ON CONFLICT(cycle) DO NOTHING`).bind(now.toISOString(),today,today);
  const results=await db.batch([insert,db.prepare('INSERT INTO email_checks(day,checked) VALUES(?,?) ON CONFLICT(day) DO UPDATE SET checked=excluded.checked').bind(today,now.toISOString())]);
  return results[0].meta.changes;
}

export async function testReminder(db,id,now=new Date()){
  if(!Number.isSafeInteger(Number(id))||Number(id)<1)throw Error('Choose a sample member.');
  const m=await db.prepare(`SELECT m.id,m.name,m.email,(SELECT t.expiry FROM subscriptions s JOIN membership_terms t ON t.subscription=s.id
    WHERE s.member=m.id AND s.archived IS NULL ORDER BY t.sequence DESC LIMIT 1) expiry FROM members m WHERE m.id=?`).bind(Number(id)).first();
  if(!m)throw Error('The selected member no longer exists.');
  const expiry=m.expiry||localDay(new Date(now.getTime()+2*dayMs));
  const key='test/'+m.id+'/'+expiry;
  const result=await db.prepare(`INSERT INTO email_activity(member,cycle,kind,name,email,expiry,generated)
    VALUES(?,?,'Test',?,?,?,?) ON CONFLICT(cycle) DO NOTHING`).bind(m.id,key,m.name,m.email,expiry,now.toISOString()).run();
  return {generated:result.meta.changes,id:(await db.prepare('SELECT id FROM email_activity WHERE cycle=?').bind(key).first()).id};
}

export async function advanceDelivery(db,now=new Date()){
  // Each stage is durable. A later tick resumes interrupted work without re-queuing.
  const stamp=now.toISOString();
  await db.batch([
    db.prepare("UPDATE email_activity SET status='Processing',processing=? WHERE status='Queued' AND generated<=?").bind(stamp,isoBefore(now,1500)),
    db.prepare(`UPDATE email_activity SET completed=?,status=CASE WHEN email LIKE '%_@_%._%' THEN 'Sent' ELSE 'Failed' END,
      reason=CASE WHEN email LIKE '%_@_%._%' THEN NULL ELSE 'Invalid recipient address' END
      WHERE status='Processing' AND processing<=?`).bind(stamp,isoBefore(now,2000))
  ]);
}

export async function finishPending(db){
  if(!await db.prepare("SELECT 1 FROM email_activity WHERE status IN ('Queued','Processing') LIMIT 1").first())return;
  for(const delay of [1650,2150]){
    await new Promise(resolve=>setTimeout(resolve,delay));
    await advanceDelivery(db);
  }
}

export async function notificationActivity(db,now=new Date()){
  await checkReminders(db,now);
  await advanceDelivery(db,now);
  const [rows,check]=await Promise.all([db.prepare('SELECT * FROM email_activity ORDER BY generated DESC,id DESC').all(),
    db.prepare('SELECT checked FROM email_checks ORDER BY checked DESC LIMIT 1').first()]);
  return {rows:rows.results.map(r=>({...r,preview:preview(r)})),lastCheck:check?.checked};
}
