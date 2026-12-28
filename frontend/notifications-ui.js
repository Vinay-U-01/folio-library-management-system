import {deskRequest} from './owner-ui.js';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const state={search:'',day:'',status:'',view:'recent',feedback:''};
const timestamp=s=>new Date(s).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'});
const displayDay=s=>new Date(s+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric'});
const dayOf=s=>new Date(Date.parse(s)+19800000).toISOString().slice(0,10);
const style={Queued:'due',Processing:'issued',Sent:'returned',Failed:'overdue'};
const badge=s=>'<span class="badge '+style[s]+'">'+s+'</span>';
let timer,dialog,busy=false;

export function notificationPage(data,reload){
  const workspace=document.querySelector('#workspace'), activity=data.notifications,rows=activity.rows;
  const upcoming=data.membership.records.filter(s=>!s.archived&&s.latest.expiry>=data.today&&(Date.parse(s.latest.expiry)-Date.parse(data.today))/86400000<=7);
  const stats=[['Reminders generated',rows.length,'All notification activity'],['Simulated deliveries',rows.filter(r=>r.status==='Sent').length,'Completed successfully'],['Upcoming expiries',upcoming.length,'Within 7 days'],['Failed simulations',rows.filter(r=>r.status==='Failed').length,'Delivery simulations']];
  document.querySelector('#stats').innerHTML=stats.map(([label,note,desc])=>'<div class="stat"><div><label>'+label+'</label><strong>'+note+'</strong><small>'+desc+'</small></div></div>').join('');
  workspace.innerHTML='<section class="panel"><div class="panelhead"><div><h2>Email activity <span class="demo-indicator">Demo Mode</span></h2><p>Membership expiry reminders · simulated delivery only</p></div><div class="buttons"><button id="test-email">Test reminder</button><button id="check-email" class="primary">Run reminder check</button></div></div><div class="tools mail-tabs"><div class="buttons"><button data-view="recent">Recent activity</button><button data-view="history">View notification history</button><button data-view="loans">Book due dates</button></div></div><div id="mail-content"></div><div class="panelfoot"><span>Last check '+esc(activity.lastCheck?timestamp(activity.lastCheck)+' IST':'—')+' · Last automatic check '+esc(activity.lastAutomatic?timestamp(activity.lastAutomatic)+' IST':'—')+'</span><span role="status" id="mail-feedback">'+esc(state.feedback)+'</span></div></section>';
  function view(){
    workspace.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(state.view===b.dataset.view)));
    const content=workspace.querySelector('#mail-content');
    if(state.view==='loans'){
      const due=data.loans.filter(l=>!l.returned&&l.due>=data.today&&(Date.parse(l.due)-Date.parse(data.today))/86400000<=2);
      content.innerHTML=table(['Book','Borrower','Due date'],due.map(l=>[esc(l.title),esc(l.name),esc(l.due)]),'No books due within two days.');return;
    }
    content.innerHTML='<div class="tools member-filters"><label class="mf">Member or email<input type="search" id="q" placeholder="Search notifications" value="'+esc(state.search)+'"></label><label class="mf">Generated date (IST)<input id="mail-date" type="date" value="'+esc(state.day)+'"></label><label class="mf">Status<select id="mail-status"><option value="">All statuses</option>'+Object.keys(style).map(s=>'<option '+(s===state.status?'selected':'')+'>'+s+'</option>').join('')+'</select></label></div><div id="mail-rows"></div>';
    function renderRows(){
      const matched=rows.filter(r=>(!state.status||state.status===r.status)&&(!state.day||dayOf(r.generated)===state.day)&&[r.name,r.email].some(v=>v.toLowerCase().includes(state.search.trim().toLowerCase())));
      const visible=state.view==='recent'?matched.slice(0,8):matched;
      content.querySelector('#mail-rows').innerHTML=table(['Generated (IST)','Recipient','Type','Status','Email'],visible.map(r=>[esc(timestamp(r.generated)),esc(r.name)+'<span class="sub">'+esc(r.email)+'</span>',r.kind,badge(r.status),'<button data-preview="'+r.id+'">Preview email</button>']),rows.length?'No matching notifications.':'No reminders generated. Run a check or select a sample member for a test reminder.');
    }
    content.querySelector('#q').oninput=e=>{state.search=e.target.value;renderRows()};
    content.querySelector('#mail-date').oninput=e=>{state.day=e.target.value;renderRows()};
    content.querySelector('#mail-status').onchange=e=>{state.status=e.target.value;renderRows()};
    renderRows();
  }
  function openDialog(title,body){
    if(!dialog){dialog=document.createElement('dialog');dialog.className='membership-dialog mail-dialog';dialog.setAttribute('aria-labelledby','mail-heading');document.body.append(dialog)}
    dialog.innerHTML='<div class="dialogtop"><h2 id="mail-heading">'+title+'</h2><button class="mail-close" aria-label="Close">×</button></div>'+body;
    dialog.querySelector('.mail-close').onclick=()=>dialog.close();dialog.showModal();
  }
  function openPreview(r){
    const fields=[['From',r.preview.from],['To',r.name+' <'+r.preview.to+'>'],['Subject',r.preview.subject],['Generated',timestamp(r.generated)+' IST']];
    openDialog('Email preview','<p class="sub">Demo Mode · '+(r.kind==='Test'?'test scenario':'membership reminder')+'</p><dl class="mail-meta">'+fields.map(([k,v])=>'<dt>'+k+'</dt><dd>'+esc(v)+'</dd>').join('')+'</dl><div class="mail-body">'+esc(r.preview.body)+'</div><p>'+badge(r.status)+' · Simulated delivery</p><div class="sub">Queued '+timestamp(r.generated)+(r.processing?' · Processing '+timestamp(r.processing):'')+(r.completed?' · '+r.status+' '+timestamp(r.completed):'')+(r.reason?' · '+esc(r.reason):'')+'</div>');
  }
  async function run(payload){
    if(busy)return;busy=true;
    const controls=[...workspace.querySelectorAll('#test-email,#check-email'),...(dialog?.open?[...dialog.querySelectorAll('button')]:[])];
    controls.forEach(b=>b.disabled=true);
    try{
      const response=await deskRequest('/api/desk',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const result=await response.json();if(!response.ok)throw Error(result.error||'Reminder check failed.');
      state.feedback=payload.action==='testReminder'?(result.generated?'Test reminder queued.':'This test is already in history.'):(result.generated+' new reminder'+(result.generated===1?'':'s')+' queued.');
      if(dialog?.open)dialog.close();await reload();
    }catch(e){state.feedback=e.message;const output=dialog?.open?dialog.querySelector('[role="alert"]'):workspace.querySelector('#mail-feedback');if(output)output.textContent=e.message}
    finally{busy=false;controls.forEach(b=>b.disabled=false)}
  }
  workspace.onclick=e=>{
    const button=e.target.closest('button');if(!button)return;
    if(button.dataset.view){state.view=button.dataset.view;view();return}
    if(button.dataset.preview){openPreview(rows.find(r=>r.id===Number(button.dataset.preview)));return}
    if(button.id==='check-email'){run({action:'checkReminders'});return}
    if(button.id==='test-email'){
      openDialog('Test reminder','<form><label class="mf">Sample member<select name="member" required><option value="">Select a member</option>'+data.members.map(m=>'<option value="'+m.id+'">'+esc(m.name)+' · '+esc(m.email)+'</option>').join('')+'</select></label><p id="scenario">Preview the two-day reminder using a selected borrower.</p><p role="alert" class="error"></p><div class="formactions"><button class="primary">Generate test reminder</button></div></form>');
      const form=dialog.querySelector('form');
      const sampleExpiry=new Date(Date.parse(data.today)+2*86400000).toISOString().slice(0,10);
      dialog.querySelector('#scenario').textContent='Sample expiry: '+displayDay(sampleExpiry)+'. This simulation leaves the membership unchanged.';
      form.onsubmit=e=>{e.preventDefault();run({action:'testReminder',member:form.elements.member.value})};
    }
  };
  view();clearTimeout(timer);
  if(rows.some(r=>['Queued','Processing'].includes(r.status))){
    const poll=()=>{if(location.hash!=='#Reminders')return;
      if(dialog?.open||busy||workspace.querySelector('.member-filters :focus'))timer=setTimeout(poll,1200);
      else reload().catch(()=>{timer=setTimeout(poll,3000)})};
    timer=setTimeout(poll,1200);
  }
}
function table(headers,rows,empty){
  return '<div class="scroll"><table><thead><tr>'+headers.map(s=>'<th>'+s+'</th>').join('')+'</tr></thead><tbody>'+(rows.map(cells=>'<tr>'+cells.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')||'<tr><td class="empty" colspan="'+headers.length+'">'+empty+'</td></tr>')+'</tbody></table></div>';
}
