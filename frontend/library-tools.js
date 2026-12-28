import {panel,post,esc,table,rupees} from './operations-ui.js';
import {plans} from '../public/membership-rules.js';
import {scan,matchBook} from './barcode.js';
import {download} from './report-files.js';

let data,issue,search;
const action=(key,label)=>'<button type="button" data-tool="'+key+'">'+label+'</button>';
const localDay=value=>new Date(Date.parse(value)+19800000).toISOString().slice(0,10);
const stamp=value=>new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});
const memberName=id=>data.members.find(m=>m.id===id)?.name||'';
const bookTitle=id=>data.books.find(b=>b.id===id)?.title||'';
const membership=id=>data.membership.records.find(s=>s.member===id);
const active=s=>s&&!s.archived&&s.status==='Active'&&s.terms.some(t=>t.start<=data.today&&t.expiry>=data.today);
const waiting=book=>data.reservations.filter(r=>r.book===book&&!r.closed&&active(membership(r.member)));
const held=(book,member)=>data.loans.some(l=>l.book===book&&l.member===member&&!l.returned);
export function canIssue(book,member){
  if(!book)return true;
  const b=data.books.find(b=>b.id===book);
  const queue=waiting(book),place=queue.findIndex(r=>r.member===member);
  return b&&b.available>(place<0?queue.length:place);
}
export const heldCopies=b=>Math.min(b.available,waiting(b.id).length);
export function reservationAction(b){
  const count=waiting(b.id).length;
  return (count?' '+action('queue',count+' reserved'):'')+(b.available<=count?' '+action('reserve-'+b.id,'Reserve'):'');
}
export function renewalCell(l){
  const n=data.renewals.filter(r=>r.loan===l.id).length;
  return (!l.returned?action('renew-'+l.id,'Renew'):'')+(n?' '+action('history-'+l.id,'History ('+n+')'):'')||'—';
}
function reserve(book){
  const members=data.membership.records.filter(s=>active(s)&&!held(book,s.member)&&!waiting(book).some(r=>r.member===s.member));
  const fields='<p class="member-summary">'+esc(bookTitle(book))+' · Queue position '+(waiting(book).length+1)+'</p>';
  if(!members.length)return panel('Reserve book',fields+'<p>No eligible members. Check existing reservations, loans and membership dates.</p>');
  panel('Reserve book',fields+'<label class="mf wide">Member<select required name="member"><option value="">Select member</option>'+
    members.map(s=>'<option value="'+s.member+'">'+esc(s.name+' · '+s.code)+'</option>').join('')+'</select></label>',
    'Confirm reservation',async p=>{await post('reserve',{book,member:p.member});return 'Book reserved'});
}
function reservationStatus(r){
  if(r.closed)return r.fulfilledLoan?'Issued':'Cancelled';
  const pos=waiting(r.book).findIndex(x=>x.id===r.id);
  if(pos<0)return 'Membership required';
  return pos<data.books.find(b=>b.id===r.book).available?'Ready':'Waiting';
}
const find='<label class="mf">Search<input type="search" name="query" placeholder="Book or member"></label>';
function queuePanel(){
  const form=panel('Reservations',find+'<label class="mf">Show<select name="view"><option>Open</option><option>History</option></select></label>'+
    '<p>Ready copies are held in order. Members who need to renew keep their place but cannot collect a copy until eligible.</p><div class="wide" id="queue-list"></div>');
  form.oninput=()=>{
    const q=form.elements.query.value.toLowerCase().trim();
    const rows=data.reservations.filter(r=>Boolean(r.closed)===(form.elements.view.value==='History')).map(r=>{
      const title=bookTitle(r.book),name=memberName(r.member),code=membership(r.member)?.code||'';
      if(!(title+' '+name+' '+code).toLowerCase().includes(q))return null;
      const status=reservationStatus(r),place=waiting(r.book).findIndex(x=>x.id===r.id)+1;
      return [esc(title),esc(name)+'<span class="sub">'+esc(code)+'</span>',stamp(r.requested),status+(place?' · #'+place:''),
        r.closed?stamp(r.closed):(status==='Ready'?action('collect-'+r.id,'Issue')+' ':'')+action('cancel-'+r.id,'Cancel')];
    }).filter(Boolean);
    form.querySelector('#queue-list').innerHTML=rows.length?table(['Book','Member','Reserved (IST)','Status',form.elements.view.value==='History'?'Closed (IST)':'Actions'],rows):'<p>No matching reservations.</p>';
  };
  form.oninput();
}
function renewal(loan,history){
  const l=data.loans.find(l=>l.id===loan);
  const info='<p class="member-summary">'+esc(l.title)+' · '+esc(l.name)+'<br>Current due date '+l.due+'</p>';
  if(history)return panel('Loan renewal history',info+table(['Renewed (IST)','Previous due','New due'],data.renewals.filter(r=>r.loan===loan).map(r=>[stamp(r.recorded),r.previousDue,r.newDue])));
  const reason=l.returned?'This loan has already been returned.':l.due<data.today?'Overdue books must be returned before borrowing again.':
    !active(membership(l.member))?'Renew this borrower’s membership first.':waiting(l.book).length?'Another member has reserved this title.':'';
  if(reason)return panel('Renew loan',info+'<p>'+reason+'</p>');
  const loanDays=data.rules.loanDays;
  const due=new Date(Date.parse(l.due)+loanDays*86400000).toISOString().slice(0,10);
  panel('Renew loan',info+'<p>Extend by '+loanDays+' days to <strong>'+due+'</strong>. The daily fine rate stays at '+rupees(l.dailyFine)+'.</p>',
    'Confirm renewal',async()=>{await post('renewLoan',{loan,due:l.due,loanDays});return 'Loan renewed until '+due});
}
function activityPanel(){
  const form=panel('Activity log','<label class="mf">Search<input name="query" type="search" placeholder="Action, librarian or record"></label>'+
    '<label class="mf">Date (IST)<input name="day" type="date"></label><div class="wide" id="activity"></div>'+
    '<div class="wide panelfoot"><button type="button" id="older-prev">Previous</button><span></span><button type="button" id="older-next">Next</button></div>');
  const list=form.querySelector('#activity'),prev=form.querySelector('#older-prev'),next=form.querySelector('#older-next');
  let offset=0,version=0,timer;
  async function load(){
    const token=++version;
    prev.disabled=next.disabled=true;
    try{
      const result=await post('activity',{search:form.elements.query.value,day:form.elements.day.value,offset});
      if(token!==version)return;
      list.innerHTML=result.rows.length?table(['When (IST)','Librarian','Action','Details'],result.rows.map(r=>[stamp(r.recorded),esc(r.actor),esc(r.action),esc(r.detail)||'—'])):'No matching activity.';
      prev.disabled=!offset;next.disabled=!result.more;
      form.querySelector('.panelfoot span').textContent='Page '+(offset/25+1);
    }catch(e){list.textContent=e.message}
  }
  form.oninput=()=>{clearTimeout(timer);offset=0;timer=setTimeout(load,220)};
  prev.onclick=()=>{offset-=25;load()};next.onclick=()=>{offset+=25;load()};load();
}

const types=['Circulation','Top titles','Returns','Inventory','Memberships','Fine transactions','Reservations','Loan renewals'];
const sum=(rows,key)=>rows.reduce((total,row)=>total+row[key],0);
function report(type,from,to,query){
  const dates=day=>day&&(!from||day>=from)&&(!to||day<=to);
  const matches=(...items)=>items.join(' ').toLowerCase().includes(query.toLowerCase().trim());
  const loans=data.loans.filter(l=>dates(type==='Returns'?l.returned:l.issued)&&matches(l.title,l.name,l.author));
  if(type==='Inventory'){
    const rows=data.books.filter(b=>matches(b.title,b.author,b.isbn));
    return [['Title','Author','ISBN','Copies','On shelf','On loan','Held','Waiting'],rows.map(b=>[b.title,b.author,b.isbn,b.copies,b.available,b.copies-b.available,heldCopies(b),waiting(b.id).length-heldCopies(b)]),sum(rows,'copies')+' copies · '+sum(rows,'available')+' on shelf'];
  }
  if(type==='Top titles'){
    const counts=new Map();
    for(const l of loans)counts.set(l.book,(counts.get(l.book)||0)+1);
    const rows=[...counts].sort((a,b)=>b[1]-a[1]).map(([id,n])=>[bookTitle(id),data.books.find(b=>b.id===id).author,n]);
    return [['Title','Author','Checkouts'],rows,loans.length+(loans.length===1?' checkout · ':' checkouts · ')+rows.length+(rows.length===1?' title':' titles')];
  }
  if(type==='Memberships'){
    const terms=data.membership.records.flatMap(s=>s.terms.filter(t=>dates(t.recorded)&&matches(s.name,s.code,plans[t.months])).map(t=>({...t,s})));
    return [['Recorded','Member','ID','Plan','Event','Expiry','Fee (₹)','Payment'],terms.map(t=>[t.recorded,t.s.name,t.s.code,plans[t.months],t.sequence===1?'Registration':'Renewal',t.expiry,t.fee/100,t.payment]),terms.length+(terms.length===1?' term · ':' terms · ')+rupees(sum(terms.filter(t=>t.payment==='Paid'),'fee'))+' paid'];
  }
  if(type==='Fine transactions'){
    const entries=data.loans.flatMap(l=>l.payments.filter(p=>dates(p.recorded)&&matches(l.title,l.name,p.kind)).map(p=>({...p,l})));
    return [['Date','Book','Borrower','Type','Amount (₹)','Note'],entries.map(p=>[p.recorded,p.l.title,p.l.name,p.kind,p.amount/100,p.note]),['Paid','Waived'].map(k=>k+' '+rupees(sum(entries.filter(p=>p.kind===k),'amount'))).join(' · ')];
  }
  if(type==='Reservations'){
    const rows=data.reservations.filter(r=>dates(localDay(r.requested))&&matches(bookTitle(r.book),memberName(r.member)));
    return [['Requested','Book','Member','Status','Closed'],rows.map(r=>[localDay(r.requested),bookTitle(r.book),memberName(r.member),reservationStatus(r),r.closed?localDay(r.closed):'']),rows.filter(r=>!r.closed).length+' open · '+rows.filter(r=>r.fulfilledLoan).length+' collected'];
  }
  if(type==='Loan renewals'){
    const rows=data.renewals.filter(r=>dates(localDay(r.recorded))).map(r=>{
      const l=data.loans.find(l=>l.id===r.loan);
      return [localDay(r.recorded),l.title,l.name,r.previousDue,r.newDue];
    }).filter(row=>matches(...row));
    return [['Renewed','Book','Borrower','Previous due','New due'],rows,rows.length+(rows.length===1?' renewal':' renewals')];
  }
  return [['Title','Borrower','Issued','Due','Returned','Fine (₹)','Balance (₹)'],loans.map(l=>[l.title,l.name,l.issued,l.due,l.returned||'Open',l.fine/100,l.balance/100]),
    loans.length+(loans.length===1?' loan · ':' loans · ')+loans.filter(l=>!l.returned&&l.due<data.today).length+' overdue · '+rupees(sum(loans,'balance'))+' outstanding'];
}
function reports(){
  const form=panel('Reports & analytics','<label class="mf">Report<select name="type">'+types.map(t=>'<option>'+t+'</option>').join('')+'</select></label>'+find+
    '<label class="mf">From<input name="from" type="date"></label><label class="mf">To<input name="to" type="date"></label>'+
    '<p class="member-summary"></p><div class="wide" id="report-rows"></div><div class="buttons wide">'+
    ['Excel','CSV','PDF'].map((name,i)=>'<button type="button" data-format="'+['xlsx','csv','pdf'][i]+'">'+name+'</button>').join('')+'</div>');
  let rows,title,subtitle;
  const f=form.elements,viewer=form.querySelector('#report-rows');
  form.oninput=()=>{
    title=f.type.value;
    const inventory=title==='Inventory';
    f.from.disabled=f.to.disabled=inventory;
    const from=inventory?'':f.from.value,to=inventory?'':f.to.value;
    const invalid=from&&to&&from>to;
    const [headers,records,summary]=report(title,from,to,f.query.value);
    rows=[headers,...records];
    subtitle=[data.owner.libraryName,inventory?'As of '+data.today:(from||'Beginning')+' – '+(to||'Today'),summary].join(' · ');
    form.querySelector('.member-summary').textContent=invalid?'Choose an end date on or after the start date.':summary;
    let chart='';
    if(title==='Top titles'&&records.length)chart='<div class="rankings">'+records.slice(0,5).map(([name,,n])=>'<label>'+esc(name)+'<meter value="'+n+'" max="'+records[0][2]+'"></meter>'+n+'</label>').join('')+'</div>';
    viewer.innerHTML=invalid?'':records.length?chart+table(headers,records.slice(0,50).map(row=>row.map(esc)))+'<p class="sub">Showing '+Math.min(records.length,50)+' of '+records.length+(records.length===1?' record':' records')+'. Downloads include all matching rows.</p>':'No matching records.';
    form.querySelectorAll('[data-format]').forEach(b=>b.disabled=!!invalid||!records.length);
  };
  form.querySelectorAll('[data-format]').forEach(b=>b.onclick=()=>{
    try{download(b.dataset.format,rows,title,subtitle)}catch{form.querySelector('.error').textContent='Export failed. Select a smaller date range and try again.'}
  });
  form.oninput();
}

export function bindLibraryTools(latest,checkout,lookup){data=latest;issue=checkout;search=lookup}
document.addEventListener('click',event=>{
  const b=event.target.closest('[data-tool]');
  if(!data||!b)return;
  const [mode,id]=b.dataset.tool.split('-');
  if(mode==='reports')reports();
  if(mode==='activity')activityPanel();
  if(mode==='scan')scan(code=>search(matchBook(data.books,code).isbn));
  if(mode==='reserve')reserve(+id);
  if(mode==='queue')queuePanel();
  if(mode==='renew'||mode==='history')renewal(+id,mode==='history');
  if(mode==='collect'||mode==='cancel'){
    const r=data.reservations.find(r=>r.id===+id);
    if(mode==='collect'){b.closest('dialog').close();issue(r.book,r.member);return}
    panel('Cancel reservation','<p>Release the reservation for '+esc(bookTitle(r.book))+' held by '+esc(memberName(r.member))+'?</p>',
      'Release reservation',async()=>{await post('cancelReservation',{reservation:r.id});return 'Reservation cancelled'});
  }
});
