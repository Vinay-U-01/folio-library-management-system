import {receiptAction} from './operations-ui.js';
import {deskRequest} from './owner-ui.js';
import {plans,expiryDate,membershipStatus} from '../public/membership-rules.js';

const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=c=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(c/100);
const el=s=>document.querySelector(s);
const options=(entries,value)=>entries.map(([v,label])=>'<option value="'+escape(v)+'" '+(String(v)===String(value)?'selected':'')+'>'+escape(label)+'</option>').join('');
const label=(s,control)=>'<label class="mf">'+s+control+'</label>';
const input=(name,title,value='',type='text',attrs='')=>label(title,'<input required name="'+name+'" type="'+type+'" value="'+escape(value)+'" '+attrs+'>');
const select=(name,title,entries,value)=>label(title,'<select name="'+name+'">'+options(entries,value)+'</select>');
const table=(headers,rows)=>'<div class="scroll"><table><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>';
const row=cells=>'<tr>'+cells.map(c=>'<td>'+c+'</td>').join('')+'</tr>';
const button=(act,title,id='')=>'<button type="button" data-membership="'+act+'" data-id="'+escape(id)+'">'+title+'</button>';
const statusBadge=s=>'<span class="badge '+({'Active':'returned','Expired':'overdue','Expiring Soon':'due','Deleted':'overdue'}[s])+'">'+s+'</span>';
const fees=p=>p.months+' month'+(p.months===1?'':'s')+' · '+money(p.fee);
const planText=m=>plans[m]+' Membership';
const filters={search:'',plan:'',status:'',sort:'name',view:null};
let state,refresh,dialog;

export function membershipPage(data,reload){
  state=data;refresh=reload;
  const {records}=data.membership,live=records.filter(s=>!s.archived);
  filters.view??=live.length||!data.members.length?'records':'borrowers';
  const borrowersWithRecords=new Set(records.map(s=>s.member));
  const unenrolled=data.members.filter(m=>!borrowersWithRecords.has(m.id)).length;
  const deleted=records.length-live.length;
  const breakdown=[live.length+' enrolled',unenrolled+' unenrolled'];
  if(deleted)breakdown.push(deleted+' deleted');
  const stats=[
    ['Total borrowers',data.members.length,breakdown.join(', ')],
    ['Active memberships',live.filter(s=>s.status==='Active').length],
    ['Expired memberships',live.filter(s=>s.status==='Expired').length],
    ['Expiring soon',live.filter(s=>s.status==='Expiring Soon').length],
    ['Total renewals',records.reduce((n,s)=>n+s.terms.length-1,0)]
  ];
  el('#stats').innerHTML=stats.map(([label,count,detail])=>'<div class="stat"><div><label>'+label+'</label><strong>'+count+'</strong>'+(detail?'<small>'+detail+'</small>':'')+'</div></div>').join('');
  el('#workspace').innerHTML='<section class="panel"><div class="panelhead"><div><h2>Membership records</h2><p>Register borrowers, manage subscriptions, and review renewals.</p></div><div class="buttons">'+button('settings','Plan settings')+'<button class="primary" data-membership="register">+ Add membership</button></div></div><div class="tools member-filters">'+select('view','Show',[['records','Memberships'],['borrowers','Borrower directory'],['archive','Deleted memberships']],filters.view)+label('Search','<input id="q" type="search" placeholder="Name, ID, mobile, or email" value="'+escape(filters.search)+'">')+select('plan','Plan',[['','All plans'],...Object.entries(plans)],filters.plan)+select('status','Status',[['','All statuses'],...['Active','Expiring Soon','Expired'].map(x=>[x,x])],filters.status)+select('sort','Sort by',[['name','Member name'],['start','Start date ↑'],['-start','Start date ↓'],['expiry','Expiry date ↑'],['-expiry','Expiry date ↓']],filters.sort)+'</div><div id="member-rows"></div></section>';
  const tools=el('.member-filters');
  tools.oninput=e=>{filters[e.target.name||'search']=e.target.value;renderRows()};
  el('#workspace').onclick=e=>{
    const b=e.target.closest('[data-membership]');if(b)showDialog(b.dataset.membership,b.dataset.id);
  };
  renderRows();
}

function renderRows(){
  const {records}=state.membership,dir=filters.view==='borrowers',archive=filters.view==='archive';
  el('.panelhead h2').textContent=dir?'Borrower directory':archive?'Deleted memberships':'Membership records';
  const matched=state.members.map(m=>({m,s:records.find(s=>s.member===m.id)})).filter(({m,s})=>{
    if(!dir&&(!s||Boolean(s.archived)!==archive))return false;
    if(filters.plan&&Number(filters.plan)!==s?.current.months)return false;
    if(filters.status&&((!archive&&s?.archived)||filters.status!==s?.status))return false;
    return [m.name,m.email,m.id,'MEM-'+String(m.localNumber).padStart(3,'0'),s?.code,s?.id,s?.mobile].some(v=>String(v??'').toLowerCase().includes(filters.search.trim().toLowerCase()));
  });
  const sortKey=filters.sort.replace('-','');
  const sortValue=({m,s})=>sortKey==='name'?m.name:sortKey==='start'?s?.current.start||'':s?.latest.expiry||'';
  matched.sort((a,b)=>sortValue(a).localeCompare(sortValue(b))*(filters.sort.startsWith('-')?-1:1));
  const headers=dir?['Member','Member ID','Email','Joined','Books held','Current membership','Actions']:['Membership ID','Member','Member ID','Mobile','Plan','Start date','Expiry date','Fee','Status','Actions'];
  const rows=matched.map(({m,s})=>{
    const st=s?(s.archived?'Deleted':s.status):'';
    if(dir){
      const held=state.loans.filter(l=>l.member===m.id&&!l.returned);
      const titles=held.map(l=>'<span class="sub">'+escape(l.title)+'</span>').join('');
      const membership=s?statusBadge(st):'Unenrolled'+(held.length?'<span class="sub">Enrollment required for new loans</span>':'');
      return row([escape(m.name),escape(s?.code||'MEM-'+String(m.localNumber).padStart(3,'0')),escape(m.email),m.joined,held.length+titles,membership,s?button('view','View',s.id):button('register','Enroll',m.id)]);
    }
    return row([escape(s.id),escape(m.name),escape(s.code),escape(s.mobile),plans[s.current.months],s.current.start,s.latest.expiry,money(s.current.fee),statusBadge(st),button('view','View',s.id)+(s.archived?' '+button('restore','Restore membership',s.id):' '+button('edit','Edit',s.id)+' '+button('renew','Renew',s.id)+' '+button('delete','Delete',s.id))]);
  });
  el('#member-rows').innerHTML=table(headers,rows.length?rows:['<tr><td class="empty" colspan="'+headers.length+'">No matching records.</td></tr>'])+'<div class="panelfoot">'+rows.length+' records</div>';
}

function showDialog(mode,id){
  const s=state.membership.records.find(r=>r.id===id);
  const title={register:'Add membership',renew:'Renew membership',edit:'Edit member details',delete:'Delete membership',restore:'Restore membership',settings:'Plan settings',view:'Membership history'}[mode];
  if(!dialog){dialog=document.createElement('dialog');dialog.className='membership-dialog';dialog.setAttribute('aria-labelledby','membership-title');document.body.append(dialog)}
  let fields='',action='',ok='Save',success='';
  const prices=state.membership.plans,termFields=months=>select('months','Membership plan',prices.map(p=>[p.months,planText(p.months)+' · '+fees(p)]),months);
  const paymentConfirmation='<label><input required type="checkbox" name="payment" value="Paid"> I confirm the full fee was received today.</label>';
  const profile=(v={})=>input('name','Member name',v.name,'text','maxlength="200" placeholder="Enter Full Name"')+input('code','Member ID',v.code,'text','readonly')+input('mobile','Mobile number',v.mobile,'tel','inputmode="numeric" maxlength="10" pattern="[0-9]{10}" placeholder="10-digit mobile number"')+input('email','Email address',v.email,'email','maxlength="200" placeholder="name@example.com"')+input('address','Address',v.address,'text','maxlength="500" placeholder="Enter Full Address"');
  if(mode==='register'){
    const available=state.members.filter(m=>!state.membership.records.some(r=>r.member===m.id));
    fields=select('member','Borrower',[['','New borrower'],...available.map(m=>[m.id,m.name+' · '+m.email])],id)+input('generated','Membership ID','Assigned on save','text','readonly')+profile()+termFields(1)+input('start','Membership start date',state.today,'date','readonly')+'<p class="term-preview" aria-live="polite"></p>'+paymentConfirmation;
    action='registerMembership';ok='Register membership';success='Membership registered';
  }else if(mode==='settings'){
    fields=prices.map(p=>input('price'+p.months,planText(p.months)+' fee (₹)',(p.fee/100).toFixed(2),'number','min="0" step="0.01" max="9999999.99"')).join('')+input('warning','Expiring-soon window (days)',state.membership.warning,'number','min="0" max="365" step="1"')+input('password',state.membership.secured?'Administrator passphrase':'Set administrator passphrase (12+ characters)','','password','minlength="12" maxlength="200" autocomplete="'+(state.membership.secured?'current-password':'new-password')+'"');
    action='membershipSettings';success='Plan settings saved';
  }else if(s){
    const summary='<p class="member-summary"><strong>'+escape(s.name)+'</strong><br>'+escape(s.code)+' · '+escape(s.id)+'<br>'+planText(s.current.months)+' · '+s.current.start+' to '+s.current.expiry+'<br>Membership expires '+s.latest.expiry+' · '+(s.archived?'Deleted':s.status)+'</p>';
    if(mode==='renew'){
      const start=s.latest.expiry>=state.today?s.latest.expiry:state.today;
      fields=summary+termFields(s.latest.months)+input('start','Renewal term starts',start,'date','readonly')+'<p class="term-preview" aria-live="polite"></p>'+paymentConfirmation;
      action='renewMembership';ok='Confirm renewal';success='Membership renewed';
    }
    if(mode==='edit'){fields=profile(s);action='editMembership';success='Member details updated'}
    if(mode==='restore'){
      fields=summary+'<p>Restore this membership with the same member ID, dates and history? Its status will be '+escape(s.status)+'. Expired and expiring-soon memberships still require renewal before borrowing.</p>';
      action='restoreMembership';ok='Restore membership';success='Membership restored';
    }
    if(mode==='delete'){fields=summary+'<p>Remove this membership from current records and stop new checkouts? The borrower, loans, and complete history remain available.</p>';action='deleteMembership';ok='Delete membership';success='Membership deleted'}
    if(mode==='view'){
      fields=summary+'<p>'+escape(s.mobile)+' · '+escape(s.email)+'<br>'+escape(s.address)+'<br>Borrower joined '+s.joined+' · Membership registered '+s.registered+'</p>'+table(['Event','Recorded','Plan','Start','Previous expiry','New expiry','Fee','Payment','Receipt'],s.terms.map(t=>row([t.sequence===1?'Registration':'Renewal '+(t.sequence-1),t.recorded,planText(t.months),t.start,t.previousExpiry||'—',t.expiry,money(t.fee),t.payment,receiptAction(t)])));
    }
  }else return;
  dialog.innerHTML='<form><div class="dialogtop"><h2 id="membership-title">'+title+'</h2><button aria-label="Close" type="button" class="dismiss">×</button></div><div class="membership-fields">'+fields+'</div><p class="error" role="alert"></p><div class="formactions"><button class="dismiss" type="button">'+(action?'Cancel':'Close')+'</button>'+(action?'<button class="primary">'+ok+'</button>':'')+'</div></form>';
  const form=dialog.querySelector('form'),f=form.elements;
  let busy=false;
  dialog.oncancel=e=>{if(busy)e.preventDefault()};
  dialog.onclick=e=>{if(e.target.closest('.dismiss')&&!busy)dialog.close()};
  function syncBorrower(){
    const m=state.members.find(m=>m.id===Number(f.member.value));
    f.name.value=m?.name||'';
    f.email.value=m?.email||'';
    const formatId=n=>'MEM-'+String(n).padStart(3,'0');
    const records=state.membership.records;
    const highestCode=records.reduce((max,r)=>/^MEM-\d+$/i.test(r.code)?Math.max(max,Number(r.code.slice(4))):max,0);
    const highestBorrower=state.members.reduce((max,borrower)=>Math.max(max,borrower.localNumber),0);
    const borrowerCode=m?formatId(m.localNumber):'';
    f.code.readOnly=Boolean(m);
    const next=formatId(Math.max(highestCode+1,highestBorrower+(m?0:1)));
    f.code.value=m?(records.some(r=>r.code.toUpperCase()===borrowerCode)?next:borrowerCode):'';
    f.code.placeholder=m?next:next+' (next ID)';
    f.code.title='Enter the next sequential member ID shown in the field.';
  }
  function updatePreview(){
    const preview=form.querySelector('.term-preview');if(!preview)return;
    try{const expiry=expiryDate(f.start.value,f.months.value);
      preview.textContent='Expiry date '+expiry+' · Fee '+money(prices.find(p=>p.months===+f.months.value).fee)+' · '+membershipStatus(expiry,state.today,state.membership.warning);
    }catch{preview.textContent='Choose a valid start date.'}
  }
  if(mode==='register'||mode==='renew'){
    f.months.required=true;
    const required=mode==='register'?[f.name,f.code,f.mobile,f.email,f.address,f.months,f.payment]:[f.months,f.payment];
    for(const field of required){
      const label=field.closest('label');
      const caption=field===f.payment?label.lastChild:label.firstChild;
      const title=document.createElement('span');
      const marker=document.createElement('span');
      marker.className='required-marker';
      marker.setAttribute('aria-hidden','true');
      marker.textContent=' *';
      caption.replaceWith(title);
      title.append(caption,marker);
    }
    f.months.onchange=()=>{f.payment.checked=false};
  }
  if(mode==='register'){
    f.member.onchange=()=>{syncBorrower();f.payment.checked=false};
    syncBorrower();
  }
  if(f.mobile)f.mobile.oninput=()=>{
    const digits=f.mobile.value.replace(/[^0-9]/g,'');
    if(digits!==f.mobile.value)f.mobile.value=digits;
  };
  form.oninput=updatePreview;updatePreview();
  form.onsubmit=async e=>{
    e.preventDefault();if(busy||!action)return;busy=true;
    const save=form.querySelector('button.primary');save.disabled=true;
    const payload={...Object.fromEntries(new FormData(form)),action};
    if(s){payload.subscription=s.id;payload.sequence=s.latest.sequence}
    if(payload.months)payload.quotedFee=prices.find(p=>p.months===+payload.months).fee;
    try{
      const response=await deskRequest('/api/desk',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const result=await response.json();if(!response.ok)throw Error(result.error||'Could not save membership.');
      dialog.close();await refresh();el('#toast').textContent=success;setTimeout(()=>{if(el('#toast').textContent===success)el('#toast').textContent=''},3000);
    }catch(err){if(dialog.open)form.querySelector('.error').textContent=err.message;else el('#toast').textContent='Saved. Reload to refresh records.'}
    finally{busy=false;save.disabled=false}
  };
  dialog.showModal();
}
