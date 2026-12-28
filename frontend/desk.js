import {bindLibraryTools,canIssue,heldCopies,reservationAction,renewalCell} from './library-tools.js';
import {scanField} from './barcode.js';
import {bindOperations,rupees} from './operations-ui.js';
import {setupAccount,displayOwner,deskRequest,needsLogin} from './owner-ui.js';
import {notificationPage} from './notifications-ui.js';
import {membershipPage} from './membership-ui.js';
'use strict';
const $=s=>document.querySelector(s),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths={book:'M3 4q5-2 9 2 4-4 9-2v15q-5-2-9 1-4-3-9-1z M12 6v14',grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',users:'M15 20v-2a5 5 0 0 0-10 0v2 M18 13q4 1 4 6 M10 4a4 4 0 1 0 .1 0 M17 4q5 2 1 7',arrows:'M3 7h17l-4-4 M21 17H4l4 4',bell:'M4 17h16q-3-3-3-8a5 5 0 0 0-10 0q0 5-3 8z M10 20q2 2 4 0',cal:'M4 5h16v16H4z M8 2v6 M16 2v6 M4 11h16',clock:'M12 3a9 9 0 1 0 .1 0 M12 7v6l4 2',search:'M10 3a7 7 0 1 0 .1 0 M15 15l6 6',plus:'M12 4v16 M4 12h16',back:'M9 4L4 9l5 5 M5 9h9a6 6 0 0 1 0 12'};
const icon=k=>'<svg aria-hidden="true" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[k]+'"/></svg>';
// Summary tiles use a common 24-unit drawing grid.
const statGlyphs={
  book:'<path d="M12 6C9 3.8 5.5 3.5 2 4.5v14c3.5-1 7-.7 10 1.5 3-2.2 6.5-2.5 10-1.5v-14C18.5 3.5 15 3.8 12 6Zm0 0v14"/>',
  users:'<circle cx="9" cy="7" r="3.5"/><path d="M2 20v-2a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v2M16 4a3.5 3.5 0 0 1 0 7m2 2a5.5 5.5 0 0 1 4 5.3V20"/>',
  arrows:'<path d="M11 3H6a3 3 0 0 0-3 3v12a3 3 0 0 1 3-3h5m7-4v9H6a2.5 2.5 0 0 1 0-5M13 6h9m-4-4 4 4-4 4"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>'
};
const statIcon=k=>'<svg class="stat-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">'+statGlyphs[k]+'</svg>';
const nav={Dashboard:'grid',Catalog:'book',Members:'users',Circulation:'arrows',Reminders:'bell'};
let data,query='',filter='All statuses',page=0,action,selectedBookId;
const tab=()=>Object.hasOwn(nav,location.hash.slice(1))?location.hash.slice(1):'Dashboard';
const fmt=d=>new Date(d+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
const days=(a,b)=>Math.round((Date.parse(a)-Date.parse(b))/86400000);
const dueIn=l=>days(l.due,data.today);
const status=l=>l.returned?'Returned':dueIn(l)<0?'Overdue':dueIn(l)<=2?'Due soon':'Issued';
const badge=s=>'<span class="badge '+({'Due soon':'due',Overdue:'overdue',Returned:'returned',Issued:'issued',Available:'returned','On loan':'due',Reserved:'issued','Partly on loan':'issued',Sent:'returned',Pending:'due',Active:'returned',Skipped:'due'}[s])+'">'+s+'</span>';
const fine=l=>l.fine?'<button type="button" data-op="fine-'+l.id+'">'+rupees(l.balance||l.fine)+'</button><span class="sub">'+(l.balance?'Outstanding':l.payments.every(p=>p.kind===l.payments[0].kind)?l.payments[0].kind:'Settled')+'</span>':'—';
const colors=['#314c58','#ca9c54','#4d674b','#b76c4c','#5e667c','#9c7067','#4f6861','#92644a'];
const bookcell=(title,author,id)=>'<div class="bookcell"><span aria-hidden="true" class="cover" style="background-color:'+colors[(id-1)%8]+'">'+esc(title)+'</span><div><strong>'+esc(title)+'</strong><span class="sub">'+esc(author)+'</span></div></div>';
const btn=(a,s,k,primary=false)=>'<button data-action="'+a+'" class="'+(primary?'primary':'')+'">'+icon(k)+s+'</button>';
$('#brandIcon').innerHTML=icon('book');
$('nav').innerHTML=Object.entries(nav).map(([n,k])=>'<a href="#'+n+'">'+icon(k)+n+'</a>').join('');
setupAccount();
let readVersion=0;
async function reload(){const version=++readVersion;const res=await deskRequest('/api/desk');if(!res)return;if(!res.ok)throw Error('The library database is unavailable.');const latest=await res.json();if(version===readVersion){data=latest;displayOwner(data.owner);render()}}
function render(){
 bindOperations(data,reload);
 bindLibraryTools(data,(book,member)=>{
   modal('issue');
   $('#f-book').value=book;$('#f-book').onchange();$('#f-member').value=member;
 },isbn=>{filter='All statuses';query=isbn;page=0;render()});
 const t=tab(),open=data.loans.filter(l=>!l.returned),total=data.books.reduce((a,b)=>a+b.copies,0);
 $('nav').querySelectorAll('a').forEach(a=>a.classList.toggle('active',a.hash==='#'+t));$('#crumb').textContent=t;$('#calendar').innerHTML=icon('cal')+fmt(data.today);
 const subtitles={Dashboard:'Your collection, members, and circulation in one place.',Catalog:'Find a title and check how many copies are on the shelf.',Members:'Manage library memberships and borrower details.',Circulation:'Track issued books, returns, due dates, and fines.',Reminders:'Review membership reminders, delivery activity, and email previews.'};
 $('.hero h1').textContent=({Dashboard:'Library overview',Catalog:'Book catalog',Members:'Membership management',Circulation:'Circulation desk',Reminders:'Email notifications'})[t];$('.hero p').textContent=subtitles[t];
 if(t==='Reminders'){notificationPage(data,reload);return}
 if(t==='Members'){membershipPage(data,reload);return}
 const stats=[['Total books',total,data.books.length+' unique titles','book',''],['Total members',data.members.length,'Registered borrowers','users','gold'],['Books on loan',open.length,'Currently issued','arrows','blue'],['Overdue books',open.filter(l=>status(l)==='Overdue').length,'Past their due date','clock','red']];
 $('#stats').innerHTML=stats.map(([s,n,h,k,c])=>'<div class="stat"><div><label>'+s+'</label><strong>'+n+'</strong><small>'+h+'</small></div><span class="tile '+c+'">'+statIcon(k)+'</span></div>').join('');
 const titles={Dashboard:['Circulation desk','Search and manage your library loans.'],Catalog:['Book collection','Search by title, author, or ISBN.'],Members:['Member directory','Find borrowers by name, ID, or email.'],Circulation:['Loan register','View loan history and process returns.'],Reminders:['Reminder queue','Reminders are due two days before a book is due.']};
 const queues='<button type="button" data-tool="queue">Reservations</button>';
 const btns=t==='Catalog'?'<button type="button" data-tool="scan">Scan barcode</button>'+queues+btn('book','Add book','plus',true):
   (t==='Circulation'?queues+'<button type="button" data-op="fines">Fine payments</button>':
   '<button type="button" data-tool="reports">Reports</button><button type="button" data-tool="activity">Activity log</button>')+
   btn('return','Return book','back')+btn('issue','Issue book','plus',true);
 const statuses=t==='Catalog'?['Available','On loan','Reserved']:['Issued','Due soon','Overdue','Returned'];
 $('#workspace').innerHTML='<div class="panel"><div class="panelhead"><div><h2>'+titles[t][0]+'</h2><p>'+titles[t][1]+'</p></div><div class="buttons">'+btns+'</div></div>' + '<div class="tools"><label class="search">'+icon('search')+'<input id="q" aria-label="Search records" placeholder="'+(t==='Catalog'?'Search title, author, or ISBN…':t==='Members'?'Search members…':'Search books or members…')+'"></label>'+(!['Members','Reminders'].includes(t)?'<select aria-label="Filter by status" id="filter">'+['All statuses',...statuses].map(s=>'<option>'+s+'</option>').join('')+'</select>':'')+'</div><div class="scroll"><table><thead></thead><tbody></tbody></table></div><div class="panelfoot"></div></div>';
 $('#q').value=query;$('#q').oninput=e=>{query=e.target.value;page=0;rows()};if($('#filter')){$('#filter').value=filter;$('#filter').onchange=e=>{filter=e.target.value;page=0;rows()}}rows()
}
function rows(){const t=tab(),catalog=t==='Catalog',members=t==='Members',rem=t==='Reminders';
 const membershipByMember=new Map(data.membership.records.map(s=>[s.member,s.archived?'Deleted':s.status]));
 const headers=catalog?['Book details','ISBN','Total copies','Available','On loan','Status','Actions']:members?['Member name','Membership ID','Email','Joined','Open loans']:rem?['Book details','Member','Due date','Delivery']:['Book details','Member','Issue date','Due date','Status','Fine','Renewal'];
 const source=catalog?data.books:members?data.members:rem?data.loans.filter(l=>l.sent||(!l.returned&&dueIn(l)>=0&&dueIn(l)<=2)):data.loans;
 const memid=id=>data.membership.records.find(s=>s.member===id)?.code||'MEM-'+String(data.members.find(m=>m.id===id)?.localNumber??id).padStart(3,'0');
 const onLoan=book=>book.copies-book.available;
 const records=source.filter(r=>{
   const matchesStatus=filter==='All statuses'||(catalog
     ? (filter==='Available'?r.available>heldCopies(r):filter==='Reserved'?heldCopies(r)>0:onLoan(r)>0)
     : filter===(members?'Active':status(r)));
   return matchesStatus&&[r.title,r.author,r.isbn,r.name,r.email,(catalog?'':memid(r.member||r.id))].some(x=>String(x||'').toLowerCase().includes(query.toLowerCase().trim()));
 });
 page=Math.min(page,Math.max(0,Math.ceil(records.length/6)-1));
 $('thead').innerHTML='<tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr>';
 $('tbody').innerHTML=records.slice(page*6,page*6+6).map(r=>{const cells=catalog?[bookcell(r.title,r.author,r.id),esc(r.isbn),r.copies,(r.available-heldCopies(r))+(heldCopies(r)?'<span class="sub">'+heldCopies(r)+' held</span>':''),onLoan(r),badge(!r.available?'On loan':heldCopies(r)===r.available?'Reserved':onLoan(r)?'Partly on loan':'Available'),
 '<button type="button" data-action="editBook" data-id="'+r.id+'">Edit</button> <button type="button" data-action="deleteBook" data-id="'+r.id+'">Delete</button>'+reservationAction(r)]:members?[esc(r.name),memid(r.id),esc(r.email),fmt(r.joined),data.loans.filter(l=>l.member===r.id&&!l.returned).length]:rem?[bookcell(r.title,r.author,r.book),esc(r.name),fmt(r.due),badge(r.sent?'Sent':r.email.toLowerCase().endsWith('@example.invalid')?'Skipped':'Pending')]:[bookcell(r.title,r.author,r.book),esc(r.name)+'<span class="sub">Membership now: '+esc(membershipByMember.get(r.member)||'Unenrolled')+'</span>',fmt(r.issued),fmt(r.due),badge(status(r)),fine(r),renewalCell(r)];return '<tr>'+cells.map(c=>'<td>'+c+'</td>').join('')+'</tr>'}).join('')||'<tr><td class="empty" colspan="'+headers.length+'">No matching records.</td></tr>';
 $('.panelfoot').innerHTML='<span>'+records.length+' record'+(records.length===1?'':'s')+'</span><div><button aria-label="Previous page" id="prev" '+(!page?'disabled':'')+'>‹</button> &nbsp; '+(page+1)+' / '+Math.max(1,Math.ceil(records.length/6))+' &nbsp; <button aria-label="Next page" id="next" '+((page+1)*6>=records.length?'disabled':'')+'>›</button></div>';$('#prev').onclick=()=>{page--;rows()};$('#next').onclick=()=>{page++;rows()}
}
function modal(a,bookId){
 selectedBookId=bookId;
 const book=data.books.find(b=>b.id===bookId);
 const editing=a==='editBook', deleting=a==='deleteBook';
 const hasHistory=deleting&&(data.loans.some(l=>l.book===bookId)||data.reservations.some(r=>r.book===bookId));
 if((editing||deleting)&&!book)return;
 action=a;$('#formtitle').textContent=({issue:'Issue book',return:'Return book',book:'Add book',editBook:'Edit book',deleteBook:'Delete book',member:'Add member'})[a];$('#submit').textContent=$('#formtitle').textContent;
 const input=(n,s,type='text')=>'<label for="f-'+n+'">'+s+'</label><input id="f-'+n+'" required maxlength="200" name="'+n+'" type="'+type+'" '+(type==='number'?'min="1" step="1" value="1"':'')+'>';
 const select=(n,s,opts)=>'<label for="f-'+n+'">'+s+'</label><select required name="'+n+'" id="f-'+n+'"><option value="">Select '+s.toLowerCase()+'</option>'+opts.map(([v,k])=>'<option value="'+v+'">'+esc(k)+'</option>').join('')+'</select>';
 $('#fields').innerHTML=deleting?'<p>'+esc(hasHistory?'This title has loan or reservation history and must be retained.':'Delete '+book.title+' from the catalog? This removes all its copies.')+'</p>':(a==='book'||editing)?input('title','Title')+input('author','Author')+input('isbn','ISBN')+input('copies','Copies','number'):a==='member'?input('name','Full name')+input('email','Email address','email'):a==='issue'?select('book','Book',data.books.filter(b=>b.available).map(b=>[b.id,b.title+' · '+(b.available-heldCopies(b))+' available'+(heldCopies(b)?' · '+heldCopies(b)+' held':'')]))+select('member','Member',data.members.map(m=>[m.id,m.name+' · '+m.email]))+'<p>Due '+fmt(new Date(Date.parse(data.today)+data.rules.loanDays*86400000).toISOString().slice(0,10))+' · '+rupees(data.rules.dailyFine)+' per overdue day</p>':select('loan','Loan',data.loans.filter(l=>!l.returned).map(l=>[l.id,l.title+' · '+l.name]))+'<p id="returnInfo">Select a loan to see the final fine.</p>';
 if(editing){
   for(const field of ['title','author','isbn','copies'])$('#f-'+field).value=book[field];
   $('#f-copies').min=Math.max(1,book.copies-book.available);
   $('#submit').textContent='Save changes';
 }
 $('#submit').disabled=hasHistory;
 if(a==='issue'){
   const members=$('#f-member');
   const active=data.membership.records.filter(s=>!s.archived&&s.status==='Active'&&s.terms.some(t=>t.start<=data.today&&t.expiry>=data.today));
   const notice=document.createElement('p');
   notice.setAttribute('role','status');
   members.after(notice);
   $('#f-book').onchange=()=>{
     const selectedBook=Number($('#f-book').value);
     const eligible=active.filter(s=>canIssue(selectedBook,s.member)&&!data.loans.some(l=>l.book===selectedBook&&l.member===s.member&&!l.returned));
     const previous=members.value;
     members.replaceChildren(new Option('Select member',''),...eligible.map(s=>new Option(s.name+' · '+s.code,String(s.member))));
     if(eligible.some(s=>String(s.member)===previous))members.value=previous;
     members.disabled=eligible.length===0;
     $('#submit').disabled=members.disabled;
     notice.hidden=eligible.length>0;
     notice.textContent=active.length?'Copies are reserved or already held by eligible members.':'No members are eligible to borrow. Enroll new borrowers or renew expired and expiring-soon memberships in Members.';
   };
   $('#f-book').onchange();
 }
 if(a==='return')$('#f-loan').onchange=e=>{const l=data.loans.find(l=>l.id===Number(e.target.value));$('#returnInfo').textContent=l?'Due '+fmt(l.due)+' · Final fine '+rupees(l.fine)+' · Balance '+rupees(l.balance):'Select a loan to see the final fine.'};
 scanField(a,data.books,data.loans,$('#fields'));
 $('#dialog .error').textContent='';$('#dialog').showModal()
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(b)modal(b.dataset.action,Number(b.dataset.id));if(!saving&&e.target.matches('.cancel,.close'))$('#dialog').close()});
let saving=false;
$('#dialog').addEventListener('cancel',e=>{if(saving)e.preventDefault()});
$('#form').onsubmit=async e=>{e.preventDefault();if(saving||$('#submit').disabled)return;saving=true;$('#submit').disabled=true;try{const res=await deskRequest('/api/desk',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...(action==='issue'?data.rules:{}),...(selectedBookId?{book:selectedBookId}:{}),...Object.fromEntries(new FormData(e.target))})});const result=await res.json();if(!res.ok)throw Error(result.error);$('#dialog').close();await reload();$('#toast').textContent=({issue:'Book issued',return:'Book returned',member:'Member added',book:'Book added',editBook:'Book updated',deleteBook:'Book deleted'})[action];setTimeout(()=>$('#toast').textContent='',2500)}catch(err){if($('#dialog').open)$('#dialog .error').textContent=err.message;else $('#toast').textContent=err.message}finally{saving=false;$('#submit').disabled=false}};
window.onhashchange=()=>{filter='All statuses';query='';page=0;if(data)render()};
function refreshDesk(){
 if(needsLogin()||document.querySelector('dialog[open]')||saving)return;
 reload().catch(e=>{if(data)$('#toast').textContent=e.message;else {document.querySelector('main').hidden=false;$('#workspace').textContent=e.message}});
}
window.addEventListener('focus',refreshDesk);
setInterval(()=>{if(!document.hidden&&!$('#q')?.matches(':focus'))refreshDesk()},60000);
refreshDesk();
