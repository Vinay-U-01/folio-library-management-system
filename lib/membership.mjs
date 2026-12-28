import {passwordHash} from './owners.mjs';
import {plans, expiryDate, membershipStatus} from '../public/membership-rules.js';

export async function membershipDefaults(db,library){
  if(await db.prepare('SELECT library FROM library_settings WHERE library=?').bind(library).first())return;
  const legacy=library==='legacy';
  const settings=legacy?await db.prepare('SELECT warning,adminHash FROM membership_settings WHERE id=1').first():null;
  const fees={1:19900,3:49900,6:99900,12:199900};
  await db.batch([
    ...Object.keys(plans).map(m=>db.prepare('INSERT OR IGNORE INTO membership_plans(months) VALUES(?)').bind(+m)),
    ...Object.entries(fees).map(([months,fee])=>db.prepare(
      'INSERT OR IGNORE INTO library_prices(library,months,fee) SELECT ?,months,CASE WHEN ? THEN fee ELSE ? END FROM membership_plans WHERE months=?'
    ).bind(library,Number(legacy),fee,+months)),
    db.prepare('INSERT OR IGNORE INTO library_settings(library,warning,adminHash) VALUES(?,?,?)').bind(library,settings?.warning??7,settings?.adminHash??null)
  ]);
}

export async function membershipData(db,today,library){
  await membershipDefaults(db,library);
  const [settings,prices,subs,terms]=await Promise.all([
    db.prepare('SELECT warning,adminHash IS NOT NULL AS secured FROM library_settings WHERE library=?').bind(library).first(),
    db.prepare('SELECT months,fee FROM library_prices WHERE library=? ORDER BY months').bind(library).all(),
    db.prepare('SELECT s.*,m.name,m.email,m.joined FROM subscriptions s JOIN members m ON m.id=s.member WHERE s.library=? AND m.library=s.library ORDER BY m.name').bind(library).all(),
    db.prepare('SELECT t.* FROM membership_terms t JOIN subscriptions s ON s.id=t.subscription WHERE s.library=? ORDER BY subscription,sequence').bind(library).all()
  ]);
  const history=new Map();
  for(const t of terms.results){if(!history.has(t.subscription))history.set(t.subscription,[]);history.get(t.subscription).push(t)}
  const records=subs.results.map(s=>{
    const terms=history.get(s.id)||[], latest=terms.at(-1);
    const current=terms.findLast(t=>t.start<=today)||latest;
    return {...s,terms,current,latest,status:membershipStatus(latest.expiry,today,settings.warning)};
  });
  return {records,plans:prices.results,warning:settings.warning,secured:Boolean(settings.secured)};
}

function required(value,label,max=200){
  if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw Error('Enter a valid '+label+'.');
  return value.trim();
}
function profile(p){
  const name=required(p.name,'member name'),email=required(p.email,'email').toLowerCase();
  const address=required(p.address,'address',500);
  const mobile=p.mobile;
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Enter a valid email address.');
  if(typeof mobile!=='string'||!/^\d{10}$/.test(mobile))throw Error('Enter a mobile number containing exactly 10 digits.');
  return {name,email,address,mobile};
}
function term(db,p,sub,sequence,start,previous,today,library){
  const months=Number(p.months),expiry=expiryDate(start,months);
  if(p.payment!=='Paid')throw Error('Confirm receipt of the full membership fee before saving.');
  // Read the plan price inside the statement that records the term.
  return db.prepare(`INSERT INTO membership_terms(subscription,sequence,months,recorded,start,expiry,previousExpiry,fee,payment,paidOn)
    VALUES((SELECT id FROM subscriptions WHERE id=? AND library=? AND archived IS NULL),?,?,?,?,?,?,(SELECT fee FROM library_prices WHERE library=? AND months=? AND fee=?),?,?)`)
    .bind(sub,library,sequence,months,today,start,expiry,previous,library,months,Number(p.quotedFee),p.payment,today);
}

async function saveSettings(db,p,library){
  const row=await db.prepare('SELECT adminHash FROM library_settings WHERE library=?').bind(library).first();
  const password=required(p.password,'administrator passphrase',200);
  if(password.length<12)throw Error('Use at least 12 characters for the administrator passphrase.');
  const salt=row.adminHash?.split('.')[0]||crypto.randomUUID();
  const hash=await passwordHash(password,salt);
  if(row.adminHash&&row.adminHash!==hash)throw Error('Incorrect administrator passphrase.');
  const warning=Number(p.warning);
  if(!Number.isInteger(warning)||warning<0||warning>365)throw Error('Choose a warning period from 0 to 365 days.');
  const changes=Object.keys(plans).map(m=>{
    const raw=String(p['price'+m]??'');
    if(!/^\d{1,7}(\.\d{1,2})?$/.test(raw))throw Error('Enter a nonnegative plan fee with up to two decimal places.');
    return db.prepare('UPDATE library_prices SET fee=? WHERE library=? AND months=? AND EXISTS(SELECT 1 FROM library_settings WHERE library=? AND adminHash=?)').bind(Math.round(Number(raw)*100),library,+m,library,hash);
  });
  await db.batch([db.prepare('UPDATE library_settings SET warning=?,adminHash=? WHERE library=? AND (adminHash IS NULL OR adminHash=?)').bind(warning,hash,library,hash),...changes]);
  if((await db.prepare('SELECT adminHash FROM library_settings WHERE library=?').bind(library).first()).adminHash!==hash)throw Error('Settings were secured by another administrator.');
}

export async function membershipChange(db,p,today,library='legacy'){
  await membershipDefaults(db,library);
  const query=(sql,...args)=>db.prepare(sql).bind(...args);
  if(p.action==='membershipSettings')return saveSettings(db,p,library);
  try{
    if(p.action==='registerMembership'){
      const f=profile(p),start=required(p.start,'start date',10);
      if(start!==today)throw Error('New memberships must start today. Reopen the registration form.');
      if(p.payment!=='Paid')throw Error('Confirm receipt of the full membership fee before enrollment.');
      const code=required(p.code,'member ID',40).toUpperCase();
      const sub='SUB-'+crypto.randomUUID().toUpperCase();
      const linking=Boolean(p.member),steps=[];
      if(linking){
        const existing=await query('SELECT id FROM members WHERE id=? AND library=?',Number(p.member),library).first();
        if(!existing)throw Error('Select an existing borrower.');
        steps.push(query('UPDATE members SET name=?,email=? WHERE id=? AND library=?',f.name,f.email,existing.id,library));
      } else steps.push(query('INSERT INTO members(name,email,joined,library,number) SELECT ?,?,?,?,coalesce(max(coalesce(number,id)),0)+1 FROM members WHERE library=?',f.name,f.email,today,library,library));
      // Allocate inside the write transaction so simultaneous registrations cannot reserve the same number.
      // Include archived and previously hand-entered codes when advancing the sequence.
      steps.push(query(`WITH last_code AS (
        SELECT coalesce(max(CAST(substr(code,5) AS INTEGER)),0) AS n FROM subscriptions
        WHERE library=? AND upper(code) GLOB 'MEM-[0-9]*' AND substr(code,5) NOT GLOB '*[^0-9]*'
      ), candidate AS (
      SELECT m.id,printf('MEM-%03d',CASE
        WHEN ? AND NOT EXISTS(SELECT 1 FROM subscriptions WHERE library=m.library AND upper(code)=printf('MEM-%03d',coalesce(m.number,m.id))) THEN coalesce(m.number,m.id)
        ELSE max((SELECT n+1 FROM last_code),(SELECT max(coalesce(number,id)) FROM members WHERE library=m.library))
      END) AS code FROM members m WHERE m.email=? AND m.library=?)
      INSERT INTO subscriptions(id,member,code,mobile,address,registered,library)
      SELECT ?,id,CASE WHEN ? = code THEN code END,?,?,?,? FROM candidate`,library,Number(linking),f.email,library,sub,code,f.mobile,f.address,today,library));
      steps.push(term(db,p,sub,1,start,null,today,library));
      await db.batch(steps);return;
    }
    const sub=await query('SELECT * FROM subscriptions WHERE library=? AND id=?',library,required(p.subscription,'membership ID')).first();
    if(!sub)throw Error('Membership could not be found.');
    if(p.action==='membershipPayment'){
      if(p.payment!=='Paid')throw Error('Confirm receipt of the full payment.');
      const result=await query("UPDATE membership_terms SET payment='Paid',paidOn=? WHERE subscription=? AND id=? AND fee=? AND payment='Pending'",today,sub.id,Number(p.term),Number(p.quotedFee)).run();
      if(!result.meta.changes)throw Error('Payment changed or already recorded. Refresh the history.');
      return;
    }
    if(p.action==='editMembership'){
      const f=profile(p);
      await db.batch([query('UPDATE members SET name=?,email=? WHERE id=?',f.name,f.email,sub.member),
        query('UPDATE subscriptions SET mobile=?,address=? WHERE id=?',f.mobile,f.address,sub.id)]);
      return;
    }
    if(p.action==='deleteMembership'){
      await query('UPDATE subscriptions SET archived=? WHERE id=? AND archived IS NULL',today,sub.id).run();return;
    }
    if(p.action==='restoreMembership'){
      const result=await query('UPDATE subscriptions SET archived=NULL WHERE library=? AND id=? AND archived IS NOT NULL',library,sub.id).run();
      if(!result.meta.changes)throw Error('Membership is already restored. Refresh the records.');
      return;
    }
    if(p.action==='renewMembership'){
      const last=await query('SELECT * FROM membership_terms WHERE subscription=? ORDER BY sequence DESC LIMIT 1',sub.id).first();
      if(last.sequence!==Number(p.sequence))throw Error('Membership has changed. Reopen the renewal form.');
      if(sub.archived)throw Error('This membership has been deleted.');
      const start=last.expiry>=today?last.expiry:today;
      // Recheck archive state inside the atomic write, including racing delete requests.
      const guarded=term(db,p,sub.id,last.sequence+1,start,last.expiry,today,library);
      await guarded.run();return;
    }
    throw Error('Unknown membership operation.');
  }catch(e){
    const msg=String(e);
    if(msg.includes('UNIQUE'))throw Error('Duplicate email, member ID, mobile, enrollment or renewal. Check the record and refresh.');
    if(msg.includes('NOT NULL constraint failed: subscriptions.code'))throw Error('The member ID has changed or is incorrect. Refresh and use the next sequential member ID.');
    if(msg.includes('NOT NULL'))throw Error('The plan price or membership changed. Refresh and try again.');
    throw e;
  }
}
