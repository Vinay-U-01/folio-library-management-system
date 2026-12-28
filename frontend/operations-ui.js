import {deskRequest} from './owner-ui.js';
import {passwordError,passwordHint,mismatchMessage} from '../lib/password-rules.mjs';
import {plans} from '../public/membership-rules.js';

export {panel,post,esc,table};
export const rupees=value=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(value/100);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const input=(key,label,value='',type='text',attrs='maxlength="200"')=>'<label class="mf">'+label+'<input required type="'+type+'" name="'+key+'" value="'+esc(value)+'" '+attrs+'></label>';
const button=(key,text)=>'<button type="button" data-op="'+key+'">'+text+'</button>';
const current=input('currentPassword','Current password','','password','autocomplete="current-password" maxlength="256"');
const choice=(name,label,items)=>'<label class="mf">'+label+'<select name="'+name+'">'+items.map(x=>'<option>'+x+'</option>').join('')+'</select></label>';
const check=label=>'<label class="wide"><input type="checkbox" required> '+label+'</label>';
const table=(heads,rows)=>'<div class="scroll"><table><thead><tr>'+heads.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
const dialog=document.createElement('dialog');
dialog.className='membership-dialog operations';
dialog.setAttribute('aria-labelledby','operation-title');
document.body.append(dialog);
let data,reload,busy=false;

async function post(action,payload){
  const response=await deskRequest('/api/desk',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,action})});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'Could not complete this action.');
  return result;
}
function panel(title,fields,label,submit){
  dialog.innerHTML='<form><div class="dialogtop"><h2 id="operation-title">'+title+'</h2><button type="button" data-op="close" aria-label="Close">×</button></div><div class="membership-fields">'+fields+'</div><p role="alert" class="error"></p><div class="formactions">'+button('close',label?'Cancel':'Close')+(label?'<button class="primary">'+label+'</button>':'')+'</div></form>';
  const form=dialog.querySelector('form');
  form.onsubmit=async event=>{
    event.preventDefault();
    if(!submit||busy)return;
    const payload=Object.fromEntries(new FormData(form));
    busy=true;
    const save=form.querySelector('.primary');
    save.disabled=true;
    const error=form.querySelector('.error');
    error.textContent='';
    try{
      const message=await submit(payload);
      dialog.close();
      if(message){
        const toast=document.querySelector('#toast');
        toast.textContent=message;
        setTimeout(()=>{if(toast.textContent===message)toast.textContent=''},4500);
        try{await reload()}catch{toast.textContent='Saved. Refresh the page to update the records.'}
      }
    }catch(e){error.textContent=e.message}
    finally{save.disabled=false;busy=false}
  };
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  return form;
}
dialog.oncancel=e=>{if(busy)e.preventDefault()};
dialog.addEventListener('close',()=>{if(!dialog.open)dialog.replaceChildren()});

function settings(page){
  const owner=data.owner;
  const tabs='<div class="buttons wide">'+[['profile','Profile'],['password','Password'],['rules','Borrowing rules'],['backup','Backup & restore']].map(([id,title])=>'<button type="button" data-op="'+id+'" aria-pressed="'+(id===page)+'">'+title+'</button>').join('')+'</div>';
  if(page==='profile'){
    const form=panel('Library settings',tabs+
      input('libraryName','Library name',owner.libraryName)+input('name','Librarian full name',owner.name)+
      input('email','Login email address',owner.email,'email')+input('mobile','Mobile number',owner.mobile,'tel','inputmode="numeric" maxlength="10" pattern="[0-9]{10}"')+
      input('address','Library address',owner.address,'text','maxlength="500"')+current,
      'Save profile',async p=>{await post('updateProfile',p);return 'Library profile updated'});
    const phone=form.elements.mobile;
    phone.oninput=()=>{phone.value=phone.value.replace(/\D/g,'')};
  }
  if(page==='password')panel('Change password',tabs+current+
    input('password','New password','','password','autocomplete="new-password" minlength="8" maxlength="256"')+
    input('confirm','Confirm new password','','password','autocomplete="new-password" maxlength="256"')+
    '<p>'+esc(passwordHint)+' Other signed-in devices will be logged out.</p>',
    'Change password',async p=>{
      if(passwordError(p.password))throw Error(passwordError(p.password));
      if(p.password!==p.confirm)throw Error(mismatchMessage);
      await post('changePassword',p);return 'Password changed';
    });
  if(page==='rules')panel('Borrowing rules',tabs+
    input('loanDays','Loan period (days)',data.rules.loanDays,'number','min="1" max="365" step="1"')+
    input('dailyFine','Daily overdue fine (₹)',(data.rules.dailyFine/100).toFixed(2),'number','min="0" max="10000" step="0.01"')+
    '<p>Applies to new loans. Existing due dates and fine rates stay unchanged.</p>',
    'Save rules',async p=>{await post('borrowingRules',p);return 'Borrowing rules updated'});
  if(page==='backup')panel('Backup & restore',tabs+
    '<p>Save this library’s books, borrowers, loans, reservations, renewals, memberships, payments, activity and notification history, and plan rules. Store the file privately. It contains personal data, but no passwords or login credentials.</p>'+
    button('download','Download backup')+button('restore','Restore from file'));
  if(page==='download')panel('Download backup',current,'Download JSON',async p=>{
    const file=await post('backup',p);
    const url=URL.createObjectURL(new Blob([JSON.stringify(file)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='Folio-'+data.today+'.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  });
  if(page==='restore'){
    const form=panel('Restore library',
      '<p>Choose a signed backup from this library. Restore adds missing records and keeps existing entries, including edits and archived memberships. Account details stay unchanged.</p>'+
      '<label class="mf wide">Folio backup<input type="file" required name="file" accept=".json,application/json"></label>'+
      '<p class="sub" id="backup-info" role="status"></p>'+current+
      '<label class="wide"><input type="checkbox" name="settings"> Also replace borrowing rules, plan fees and the expiry warning period with the saved values.</label>'+
      check('I confirm this restore.'),'Restore missing records',async p=>{
        const file=await readFile(p.file);
        const result=await post('restoreBackup',{currentPassword:p.currentPassword,file,settings:Boolean(p.settings)});
        return result.restored+' missing records restored'+(p.settings?' · Settings restored':'');
      });
    const info=form.querySelector('#backup-info');
    form.elements.file.onchange=async e=>{
      form.querySelectorAll('[type=checkbox]').forEach(c=>c.checked=false);
      try{
        const {data:b}=await readFile(e.target.files[0]);
        info.textContent='Saved '+new Date(b.created).toLocaleString('en-IN')+' · '+b.books.length+' titles · '+b.members.length+' members · '+b.loans.length+' loans';
      }catch(error){info.textContent=error.message}
    };
  }
}
async function readFile(file){
  if(!file||file.size>15*1024*1024)throw Error('Choose a backup up to 15 MB.');
  try{
    const result=JSON.parse(await file.text());
    if(result.data.library===data.owner.library&&result.data.version===1)return result;
  }catch{}
  throw Error('Choose a valid backup for this library.');
}

function fineList(){
  const fines=data.loans.filter(l=>l.fine>0);
  const sum=kind=>fines.reduce((total,l)=>total+l.payments.filter(p=>p.kind===kind).reduce((n,p)=>n+p.amount,0),0);
  const form=panel('Fine payments','<p class="member-summary">Outstanding '+rupees(fines.reduce((n,l)=>n+l.balance,0))+' · Paid '+rupees(sum('Paid'))+' · Waived '+rupees(sum('Waived'))+'</p>'+
    '<label class="mf">Search<input name="search" type="search" placeholder="Book or borrower"></label>'+choice('status','Status',['All fines','Unpaid','Partly settled','Paid','Waived','Mixed'])+'<div class="wide" id="fine-list"></div>');
  form.oninput=()=>{
    const rows=[];
    for(const l of fines){
      const kinds=new Set(l.payments.map(p=>p.kind));
      const status=l.balance?(kinds.size?'Partly settled':'Unpaid'):kinds.size>1?'Mixed':l.payments[0].kind;
      if(form.elements.status.value!=='All fines'&&form.elements.status.value!==status)continue;
      if(!(l.title+' '+l.name).toLowerCase().includes(form.elements.search.value.toLowerCase().trim()))continue;
      rows.push([esc(l.name)+'<span class="sub">'+esc(l.title)+'</span>',rupees(l.fine),rupees(l.balance),status,button('fine-'+l.id,l.balance?'Manage':'History')]);
    }
    form.querySelector('#fine-list').innerHTML=rows.length?table(['Borrower','Fine','Balance','Status','Actions'],rows):'No matching fines.';
  };
  form.oninput();
}
function finePanel(id){
  const l=data.loans.find(x=>x.id===id);
  if(!l)return;
  let fields='<p class="member-summary">'+esc(l.name)+' · '+esc(l.title)+'<br>Due '+esc(l.due)+' · '+rupees(l.dailyFine)+' per day · Total '+rupees(l.fine)+' · Outstanding '+rupees(l.balance)+'</p>';
  if(!l.returned)fields+='<p>Overdue charges continue until the book is returned.</p>';
  if(l.payments.length)fields+=table(['Date','Type','Amount','Note'],l.payments.map(p=>[p.recorded,p.kind,rupees(p.amount),esc(p.note)]));
  if(!l.balance)return panel('Fine history',fields);
  fields+=choice('kind','Action',['Paid','Waived'])+input('amount','Amount (₹)',(l.balance/100).toFixed(2),'number','min="0.01" step="0.01" max="'+l.balance/100+'"')+
    '<label class="mf wide">Note (required for waiver)<input name="note" maxlength="200"></label>'+check('I confirm this payment or waiver.');
  const form=panel('Manage fine',fields,'Record transaction',async p=>{
    await post('finePayment',{...p,loan:id,balance:l.balance});return 'Fine transaction recorded';
  });
  form.oninput=event=>{
    form.elements.note.required=form.elements.kind.value==='Waived';
    if(event.target.type!=='checkbox')form.querySelector('[type=checkbox]').checked=false;
  };
}

export function receiptAction(t){
  return button('term-'+t.id,t.payment==='Paid'?'Receipt':'Record payment');
}
function receipt(id){
  const s=data.membership.records.find(r=>r.terms.some(t=>t.id===id));
  const t=s?.terms.find(x=>x.id===id);
  if(!t)return;
  const owner=data.owner;
  const details='<p class="member-summary">'+esc(s.name)+' · '+esc(s.code)+'<br>'+plans[t.months]+' membership · '+t.start+' to '+t.expiry+'<br>'+ (t.sequence===1?'Registration':'Renewal '+(t.sequence-1))+' · '+rupees(t.fee)+'</p>';
  if(t.payment!=='Paid'){
    panel('Record membership payment',details+check('I confirm the full membership fee was received.'),'Record payment',async()=>{
      await post('membershipPayment',{subscription:s.id,term:id,quotedFee:t.fee,payment:'Paid'});
      return 'Payment recorded. Open membership history for the receipt.';
    });return;
  }
  panel('Membership receipt','<p><strong>'+esc(owner.libraryName)+'</strong><br>'+esc(owner.address)+'<br>'+esc(owner.mobile)+' · '+esc(owner.email)+'</p>'+
    '<p>Receipt #FOL-'+String(id).padStart(6,'0')+(t.paidOn?' · Paid on ':' · Recorded on ')+esc(t.paidOn||t.recorded)+'</p>'+details+
    '<p>Membership ID '+esc(s.id)+'<br><strong>Paid in full · '+rupees(t.fee)+'</strong><br>Issued by '+esc(owner.name)+'</p>'+button('print','Print receipt'));
}
export function bindOperations(latest,refresh){data=latest;reload=refresh}
document.addEventListener('click',event=>{
  const el=event.target.closest('[data-op]');
  if(!el||busy||!data)return;
  const op=el.dataset.op;
  if(op==='close')dialog.close();
  else if(op==='print')window.print();
  else if(op==='fines')fineList();
  else if(op.startsWith('fine-'))finePanel(Number(op.slice(5)));
  else if(op.startsWith('term-')){
    el.closest('dialog')?.close();
    receipt(Number(op.slice(5)));
  }else settings(op);
});
