import {plans, expiryDate, membershipStatus} from '../public/membership-rules.js';

export async function membershipDefaults(db) {
  if(await db.prepare('SELECT id FROM membership_settings WHERE id=1').first())return;
  await db.batch([
    ...Object.keys(plans).map(m=>db.prepare('INSERT OR IGNORE INTO membership_plans(months) VALUES(?)').bind(+m)),
    db.prepare('INSERT OR IGNORE INTO membership_settings(id) VALUES(1)')
  ]);
}

export async function membershipData(db,today){
  await membershipDefaults(db);
  const [settings,prices,subs,terms]=await Promise.all([
    db.prepare('SELECT warning,adminHash IS NOT NULL AS secured FROM membership_settings WHERE id=1').first(),
    db.prepare('SELECT months,fee FROM membership_plans ORDER BY months').all(),
    db.prepare('SELECT s.*,m.name,m.email,m.joined FROM subscriptions s JOIN members m ON m.id=s.member ORDER BY m.name').all(),
    db.prepare('SELECT * FROM membership_terms ORDER BY subscription,sequence').all()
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
  const code=required(p.code,'member ID',40).toUpperCase(), address=required(p.address,'address',500);
  const mobile=required(p.mobile,'mobile number',30).replace(/[\s()+-]/g,'');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Enter a valid email address.');
  if(!/^\d{7,15}$/.test(mobile))throw Error('Enter a mobile number containing 7 to 15 digits.');
  return {name,email,code,address,mobile};
}
function term(db,p,sub,sequence,start,previous,today){
  const months=Number(p.months),expiry=expiryDate(start,months);
  if(!['Paid','Pending'].includes(p.payment))throw Error('Choose a payment status.');
  // Read the plan price inside the statement that records the term.
  return db.prepare(`INSERT INTO membership_terms(subscription,sequence,months,recorded,start,expiry,previousExpiry,fee,payment)
    VALUES((SELECT id FROM subscriptions WHERE id=? AND archived IS NULL),?,?,?,?,?,?,(SELECT fee FROM membership_plans WHERE months=? AND fee=?),?)`)
    .bind(sub,sequence,months,today,start,expiry,previous,months,Number(p.quotedFee),p.payment);
}

async function saveSettings(db,p){
  const row=await db.prepare('SELECT adminHash FROM membership_settings WHERE id=1').first();
  const password=required(p.password,'administrator passphrase',200);
  if(password.length<12)throw Error('Use at least 12 characters for the administrator passphrase.');
  const salt=row.adminHash?.split('.')[0]||crypto.randomUUID();
  const encoder=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:encoder.encode(salt),iterations:100000,hash:'SHA-256'},key,256);
  const hash=salt+'.'+Array.from(new Uint8Array(bits),b=>b.toString(16).padStart(2,'0')).join('');
  if(row.adminHash&&row.adminHash!==hash)throw Error('Incorrect administrator passphrase.');
  const warning=Number(p.warning);
  if(!Number.isInteger(warning)||warning<0||warning>365)throw Error('Choose a warning period from 0 to 365 days.');
  const changes=Object.keys(plans).map(m=>{
    const raw=String(p['price'+m]??'');
    if(!/^\d{1,7}(\.\d{1,2})?$/.test(raw))throw Error('Enter a nonnegative plan fee with up to two decimal places.');
    return db.prepare('UPDATE membership_plans SET fee=? WHERE months=? AND EXISTS(SELECT 1 FROM membership_settings WHERE id=1 AND adminHash=?)').bind(Math.round(Number(raw)*100),+m,hash);
  });
  await db.batch([db.prepare('UPDATE membership_settings SET warning=?,adminHash=? WHERE id=1 AND (adminHash IS NULL OR adminHash=?)').bind(warning,hash,hash),...changes]);
  if((await db.prepare('SELECT adminHash FROM membership_settings WHERE id=1').first()).adminHash!==hash)throw Error('Settings were secured by another administrator.');
}

export async function membershipChange(db,p,today){
  await membershipDefaults(db);
  const query=(sql,...args)=>db.prepare(sql).bind(...args);
  if(p.action==='membershipSettings')return saveSettings(db,p);
  try{
    if(p.action==='registerMembership'){
      const f=profile(p),start=required(p.start,'start date',10);
      if(start>today)throw Error('Start date must be today or earlier.');
      const sub='SUB-'+crypto.randomUUID().toUpperCase();
      const linking=Boolean(p.member),steps=[];
      if(linking){
        const existing=await query('SELECT id FROM members WHERE id=?',Number(p.member)).first();
        if(!existing)throw Error('Select an existing borrower.');
        steps.push(query('UPDATE members SET name=?,email=? WHERE id=?',f.name,f.email,existing.id));
      } else steps.push(query('INSERT INTO members(name,email,joined) VALUES(?,?,?)',f.name,f.email,today));
      steps.push(query('INSERT INTO subscriptions(id,member,code,mobile,address,registered) VALUES(?,(SELECT id FROM members WHERE email=?),?,?,?,?)',sub,f.email,f.code,f.mobile,f.address,today));
      steps.push(term(db,p,sub,1,start,null,today));
      await db.batch(steps);return;
    }
    const sub=await query('SELECT * FROM subscriptions WHERE id=?',required(p.subscription,'membership ID')).first();
    if(!sub)throw Error('Membership could not be found.');
    if(p.action==='editMembership'){
      const f=profile(p);
      await db.batch([query('UPDATE members SET name=?,email=? WHERE id=?',f.name,f.email,sub.member),
        query('UPDATE subscriptions SET code=?,mobile=?,address=? WHERE id=?',f.code,f.mobile,f.address,sub.id)]);
      return;
    }
    if(p.action==='deleteMembership'){
      await query('UPDATE subscriptions SET archived=? WHERE id=? AND archived IS NULL',today,sub.id).run();return;
    }
    if(p.action==='renewMembership'){
      const last=await query('SELECT * FROM membership_terms WHERE subscription=? ORDER BY sequence DESC LIMIT 1',sub.id).first();
      if(last.sequence!==Number(p.sequence))throw Error('Membership has changed. Reopen the renewal form.');
      if(sub.archived)throw Error('This membership has been deleted.');
      const start=last.expiry>=today?last.expiry:today;
      // Recheck archive state inside the atomic write, including racing delete requests.
      const guarded=term(db,p,sub.id,last.sequence+1,start,last.expiry,today);
      await guarded.run();return;
    }
    throw Error('Unknown membership operation.');
  }catch(e){
    const msg=String(e);
    if(msg.includes('UNIQUE'))throw Error('Duplicate email, member ID, mobile, enrollment or renewal. Check the record and refresh.');
    if(msg.includes('NOT NULL'))throw Error('The plan price or membership changed. Refresh and try again.');
    throw e;
  }
}
