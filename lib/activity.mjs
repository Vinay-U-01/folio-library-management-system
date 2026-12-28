const actions={
  register:'Library registered',login:'Signed in',logout:'Signed out',resetPassword:'Password reset',
  updateProfile:'Profile updated',changePassword:'Password changed',borrowingRules:'Borrowing rules changed',
  backup:'Backup created',restoreBackup:'Backup restored',membershipSettings:'Plan settings changed',
  registerMembership:'Membership registered',editMembership:'Member edited',deleteMembership:'Membership archived',
  restoreMembership:'Membership restored',renewMembership:'Membership renewed',membershipPayment:'Membership payment recorded',
  book:'Book added',editBook:'Book edited',deleteBook:'Book deleted',member:'Borrower added',
  issue:'Book issued',return:'Book returned',reserve:'Book reserved',cancelReservation:'Reservation cancelled',
  renewLoan:'Loan renewed',finePayment:'Fine transaction',checkReminders:'Reminders checked',testReminder:'Test reminder requested'
};
// Never serialize a request into the log. Only record identifiers and selected display fields.
export function logStatement(db,library,p,extra=''){
  const details=[];
  if(['editBook','book'].includes(p.action))details.push(p.title);
  if(['issue','reserve','deleteBook','editBook'].includes(p.action))details.push('Book #'+Number(p.book));
  if(['issue','reserve','testReminder'].includes(p.action))details.push('Borrower #'+Number(p.member));
  if(['return','renewLoan','finePayment'].includes(p.action))details.push('Loan #'+Number(p.loan));
  if(p.action==='cancelReservation')details.push('Reservation #'+Number(p.reservation));
  if(p.action==='finePayment')details.push(p.kind+' ₹'+Number(p.amount).toFixed(2));
  if(p.action==='registerMembership')details.push(p.code);
  if(['editMembership','deleteMembership','restoreMembership','renewMembership','membershipPayment'].includes(p.action))details.push(p.subscription);
  if(p.action==='borrowingRules')details.push(p.loanDays+' days, ₹'+Number(p.dailyFine).toFixed(2)+'/day');
  if(extra)details.push(extra);
  return db.prepare(`INSERT INTO activity_log(id,library,recorded,actor,action,detail)
    SELECT ?,library,?,name,?,? FROM owners WHERE library=?`)
    .bind(crypto.randomUUID(),new Date().toISOString(),actions[p.action],details.join(' · ').slice(0,400),library);
}
export async function activity(db,library,p){
  const offset=Number(p.offset||0);
  if(!Number.isSafeInteger(offset)||offset<0)throw Error('Invalid page.');
  const parts=['library=?'],values=[library];
  if(p.search){
    parts.push("instr(lower(actor||' '||action||' '||detail),lower(?))>0");
    values.push(String(p.search).slice(0,200));
  }
  if(p.day){
    parts.push("date(recorded,'+330 minutes')=?");
    values.push(String(p.day));
  }
  const {results}=await db.prepare('SELECT recorded,actor,action,detail FROM activity_log WHERE '+parts.join(' AND ')+
    ' ORDER BY recorded DESC,rowid DESC LIMIT 26 OFFSET ?').bind(...values,offset).all();
  return {rows:results.slice(0,25),more:results.length>25};
}
