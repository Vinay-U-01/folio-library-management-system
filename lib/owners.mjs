import {logStatement} from './activity.mjs';
import {passwordError,mismatchMessage} from './password-rules.mjs';

const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), b=>b.toString(16).padStart(2,'0')).join('');
const secret = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const digest = async value => hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)));

export async function passwordHash(password,salt=crypto.randomUUID()){
  const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:encoder.encode(salt),iterations:100000,hash:'SHA-256'},key,256);
  return salt+'.'+hex(bits);
}
function matches(a,b){
  if(!b||a.length!==b.length)return false;
  let diff=0;
  for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
function cookie(req,value,age){
  const secure=new URL(req.url).protocol==='https:'?'; Secure':'';
  return 'folio_session='+value+'; Path=/; HttpOnly; SameSite=Lax'+secure+(age==null?'':'; Max-Age='+age);
}
async function sessionKey(req){
  const token=req.headers.get('cookie')?.match(/(?:^|;\s*)folio_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  return token?digest(token):null;
}
export async function currentOwner(req,db){
  const key=await sessionKey(req);
  if(!key)return null;
  return db.prepare(`SELECT o.library,o.name,o.libraryName,o.email,o.mobile,o.address FROM owner_sessions s
    JOIN owners o ON o.library=s.library WHERE s.digest=? AND s.expires>?`)
    .bind(key,Date.now()).first();
}
async function recordAttempt(db,bucket,now){
  const attempt=await db.prepare(`INSERT INTO owner_attempts(bucket,expires,count) VALUES(?,?,1)
    ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN expires<=? THEN 1 ELSE count+1 END,
    expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING count`)
    .bind(bucket,now+900000,now,now).first();
  if(attempt.count>10)throw Error('Too many attempts. Try again in 15 minutes.');
}
export async function verifyOwner(db,library,password){
  const bucket=await digest('settings|'+library);
  await recordAttempt(db,bucket,Date.now());
  const owner=await db.prepare('SELECT passwordHash FROM owners WHERE library=?').bind(library).first();
  if(!owner||typeof password!=='string'||!password||password.length>256||
    !matches(await passwordHash(password,owner.passwordHash.split('.')[0]),owner.passwordHash))
    throw Error('Enter your correct current password.');
  await db.prepare('DELETE FROM owner_attempts WHERE bucket=?').bind(bucket).run();
  return owner.passwordHash;
}
export async function editOwner(req,db,library,p){
  const old=await verifyOwner(db,library,p.currentPassword);
  if(p.action==='changePassword'){
    const error=typeof p.password==='string'&&p.password.length<=256?passwordError(p.password):'Enter a valid new password.';
    if(error)throw Error(error);
    if(p.password!==p.confirm)throw Error(mismatchMessage);
    if(p.password===p.currentPassword)throw Error('Choose a different password.');
    const hash=await passwordHash(p.password);
    const [updated]=await db.batch([
      db.prepare('UPDATE owners SET passwordHash=? WHERE library=? AND passwordHash=?').bind(hash,library,old),
      db.prepare('DELETE FROM owner_sessions WHERE library=? AND digest<>? AND EXISTS(SELECT 1 FROM owners WHERE library=? AND passwordHash=?)')
        .bind(library,await sessionKey(req),library,hash)
    ]);
    if(!updated.meta.changes)throw Error('Credentials changed. Sign in again.');
    return;
  }
  const email=field(p.email,'email address').toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Enter a valid email address.');
  if(typeof p.mobile!=='string'||!/^\d{10}$/.test(p.mobile))throw Error('Enter a 10-digit mobile number.');
  try{
    const result=await db.prepare('UPDATE owners SET libraryName=?,name=?,email=?,mobile=?,address=? WHERE library=? AND passwordHash=?')
      .bind(field(p.libraryName,'library name'),field(p.name,'librarian name'),email,p.mobile,field(p.address,'address',500),library,old).run();
    if(!result.meta.changes)throw Error('Credentials changed. Sign in again.');
  }catch(e){if(String(e).includes('UNIQUE'))throw Error('This email is already in use.');throw e}
}
const invalid='Check your email and password.';
function field(value,label,max=200){
  if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw Error('Enter a valid '+label+'.');
  return value.trim();
}
export async function account(req,db,p,setupKey){
  const reply=(data,token,age)=>Response.json(data,{headers:{'Cache-Control':'no-store','Set-Cookie':cookie(req,token,age)}});
  if(p.action==='logout'){
    const key=await sessionKey(req);
    const owner=key&&await currentOwner(req,db);
    if(owner)await db.batch([logStatement(db,owner.library,p),db.prepare('DELETE FROM owner_sessions WHERE digest=?').bind(key)]);
    else if(key)await db.prepare('DELETE FROM owner_sessions WHERE digest=?').bind(key).run();
    return reply({ok:true},'',0);
  }
  const email=field(p.email,'email address').toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Enter a valid email address.');
  const password=p.password;
  if(typeof password!=='string'||password.length>256||!password)throw Error(invalid);
  if(p.action==='register'||p.action==='resetPassword'){
    const error=passwordError(password);
    if(error)throw Error(error);
    if(password!==p.confirm)throw Error(mismatchMessage);
  }
  const now=Date.now();
  const bucket=await digest(p.action==='register'&&p.claim?'link-existing':p.action+'|'+email);
  await recordAttempt(db,bucket,now);
  // Owners registered before direct login may still have a platform identity on file.
  const existing=await db.prepare('SELECT library,passwordHash,recoveryHash FROM owners WHERE email=?').bind(email).first();
  let library=existing?.library;
  const steps=[];
  let recovery,verifiedHash;
  if(p.action==='login'){
    verifiedHash=await passwordHash(password,existing?.passwordHash.split('.')[0]);
    if(!matches(verifiedHash,existing?.passwordHash))throw Error(invalid);
  }else{
    recovery=crypto.randomUUID();
    const hash=await passwordHash(password);
    const recoveryHash=await digest(recovery);
    if(p.action==='register'){
      if(typeof p.mobile!=='string'||!/^\d{10}$/.test(p.mobile))throw Error('Enter a 10-digit mobile number.');
      library=crypto.randomUUID();
      if(p.claim){
        const settings=await db.prepare('SELECT adminHash FROM membership_settings WHERE id=1').first();
        const key=field(p.claim,'existing library passphrase');
        const valid=settings?.adminHash?matches(await passwordHash(key,settings.adminHash.split('.')[0]),settings.adminHash):matches(key,setupKey);
        if(!valid)throw Error('The existing library passphrase is incorrect or has not been configured.');
        library='legacy';
      }
      steps.push(db.prepare(`INSERT INTO owners(library,email,name,libraryName,mobile,address,passwordHash,recoveryHash)
        VALUES(?,?,?,?,?,?,?,?)`).bind(library,email,field(p.name,'full name'),field(p.libraryName,'library name'),p.mobile,field(p.address,'library address',500),hash,recoveryHash));
    }else{
      const supplied=await digest(field(p.recovery,'recovery code'));
      if(!matches(supplied,existing?.recoveryHash))throw Error('Check your email and recovery code.');
      steps.push(db.prepare('UPDATE owners SET passwordHash=?,recoveryHash=? WHERE library=? AND recoveryHash=?').bind(hash,recoveryHash,library,supplied));
      steps.push(db.prepare('DELETE FROM owner_sessions WHERE library=? AND EXISTS(SELECT 1 FROM owners WHERE library=? AND recoveryHash=?)').bind(library,library,recoveryHash));
    }
    // Require the same credentials inside the batch in case a concurrent reset won.
    steps.push(db.prepare('DELETE FROM owner_attempts WHERE bucket=?').bind(await digest('login|'+email)));
    verifiedHash=hash;
  }
  const token=secret(),seconds=p.remember?2592000:43200;
  const previous=await sessionKey(req);
  if(previous)steps.push(db.prepare('DELETE FROM owner_sessions WHERE digest=?').bind(previous));
  steps.push(db.prepare('DELETE FROM owner_sessions WHERE expires<=?').bind(now));
  steps.push(db.prepare('DELETE FROM owner_attempts WHERE expires<=? OR bucket=?').bind(now,bucket));
  steps.push(db.prepare(`INSERT INTO owner_sessions(digest,library,expires)
    SELECT ?,library,? FROM owners WHERE library=? AND passwordHash=?`)
    .bind(await digest(token),now+seconds*1000,library,verifiedHash));
  try{
    const results=await db.batch(steps);
    if(!results.at(-1).meta.changes)throw Error('Credentials changed. Please sign in again.');
  }catch(error){
    if(String(error).includes('UNIQUE'))throw Error('This email or library is already registered. Please log in.');
    throw error;
  }
  try{await logStatement(db,library,p).run()}catch{console.error('Folio account activity recording failed')}
  return reply({ok:true,recovery},token,p.remember?seconds:null);
}
