const dayMs=86400000;
export const localDay=now=>new Date(now.getTime()+19800000).toISOString().slice(0,10);
const isoBefore=(now,ms)=>new Date(now.getTime()-ms).toISOString();
const subject='Your Folio Membership Expires in 2 Days';

const sampleExpiry=now=>localDay(new Date(+now+2*dayMs));
export function preview(row){
  const expiry=row.kind==='Test'?sampleExpiry(new Date(row.generated)):row.expiry;
  return {from:'Folio Library Notifications',to:row.email,subject,
    body:'Dear '+row.name+',\n\nYour Folio library membership expires on '+expiry+', in two days. Please renew before expiry to keep borrowing books.\n\nTo renew, contact the library desk with your member ID. A librarian can help you choose a plan and confirm your new expiry date.\n\nThank you,\nFolio Library Notifications'};
}

export async function checkReminders(db,now=new Date(),manual=false,library='legacy'){
  const today=localDay(now);
  const checkKey=library==='legacy'?today:library+'/'+today;
  if(!manual&&await db.prepare('SELECT day FROM email_checks WHERE day=?').bind(checkKey).first())return 0;
  return recordCheck(db,now,library,checkKey);
}

// The scheduled sweep covers every library in one atomic batch, independent of desk visits.
async function recordCheck(db,now,library,checkKey){
  const today=localDay(now);
  const insert=db.prepare(`INSERT INTO email_activity(member,cycle,kind,name,email,expiry,generated)
    SELECT m.id,'membership/'||s.id||'/'||t.expiry,'Membership',m.name,m.email,t.expiry,?
    FROM subscriptions s JOIN members m ON m.id=s.member JOIN membership_terms t ON t.subscription=s.id
    WHERE (? IS NULL OR s.library=?) AND m.library=s.library AND s.archived IS NULL AND t.sequence=(SELECT MAX(sequence) FROM membership_terms WHERE subscription=s.id)
    AND t.expiry=date(?,'+2 days') AND EXISTS(SELECT 1 FROM membership_terms c WHERE c.subscription=s.id AND ? BETWEEN c.start AND c.expiry)
    ON CONFLICT(cycle) DO NOTHING`).bind(now.toISOString(),library,library,today,today);
  const results=await db.batch([insert,db.prepare('INSERT INTO email_checks(day,checked) VALUES(?,?) ON CONFLICT(day) DO UPDATE SET checked=excluded.checked').bind(checkKey,now.toISOString())]);
  return results[0].meta.changes;
}

export async function testReminder(db,id,now=new Date(),library='legacy'){
  if(!Number.isSafeInteger(Number(id))||Number(id)<1)throw Error('Choose a sample member.');
  const m=await db.prepare(`SELECT id,name,email FROM members WHERE id=? AND library=?`).bind(Number(id),library).first();
  if(!m)throw Error('The selected member no longer exists.');
  const expiry=sampleExpiry(now);
  const key='test/'+m.id+'/'+expiry;
  const result=await db.prepare(`INSERT INTO email_activity(member,cycle,kind,name,email,expiry,generated)
    VALUES(?,?,'Test',?,?,?,?) ON CONFLICT(cycle) DO NOTHING`).bind(m.id,key,m.name,m.email,expiry,now.toISOString()).run();
  return {generated:result.meta.changes,id:(await db.prepare('SELECT id FROM email_activity WHERE cycle=?').bind(key).first()).id};
}

export async function advanceDelivery(db,now=new Date(),library=null){
  // Each stage is durable. A later tick resumes interrupted work without re-queuing.
  const stamp=now.toISOString();
  await db.batch([
    db.prepare("UPDATE email_activity SET status='Processing',processing=? WHERE status='Queued' AND generated<=? AND (? IS NULL OR member IN (SELECT id FROM members WHERE library=?))").bind(stamp,isoBefore(now,1500),library,library),
    db.prepare(`UPDATE email_activity SET completed=?,status=CASE WHEN email LIKE '%_@_%._%' THEN 'Sent' ELSE 'Failed' END,
      reason=CASE WHEN email LIKE '%_@_%._%' THEN NULL ELSE 'Invalid recipient address' END
      WHERE status='Processing' AND processing<=? AND (? IS NULL OR member IN (SELECT id FROM members WHERE library=?))`).bind(stamp,isoBefore(now,2000),library,library)
  ]);
}

export async function finishPending(db){
  if(!await db.prepare("SELECT 1 FROM email_activity WHERE status IN ('Queued','Processing') LIMIT 1").first())return;
  for(const delay of [1650,2150]){
    await new Promise(resolve=>setTimeout(resolve,delay));
    await advanceDelivery(db);
  }
}

export async function notificationActivity(db,now=new Date(),library='legacy'){
  await checkReminders(db,now,false,library);
  await advanceDelivery(db,now,library);
  const [rows,check,automatic]=await Promise.all([db.prepare('SELECT a.* FROM email_activity a JOIN members m ON a.member=m.id WHERE m.library=? ORDER BY generated DESC,a.id DESC').bind(library).all(),
    db.prepare('SELECT checked FROM email_checks WHERE day=?').bind(library==='legacy'?localDay(now):library+'/'+localDay(now)).first(),
    db.prepare("SELECT checked FROM email_checks WHERE day GLOB 'automatic/????-??-??' ORDER BY day DESC LIMIT 1").first()]);
  return {lastAutomatic:automatic?.checked,rows:rows.results.map(r=>({...r,preview:preview(r)})),lastCheck:check?.checked};
}

export async function dailyReminders(db,now=new Date()){
  // 09:00 India time is 03:30 UTC. Before then, leave today's sweep for the timer.
  const today=localDay(now);
  if(+now<Date.parse(today+'T09:00:00+05:30'))return false;
  const key='automatic/'+today;
  if(await db.prepare('SELECT day FROM email_checks WHERE day=?').bind(key).first())return false;
  await recordCheck(db,now,null,key);
  return true;
}
