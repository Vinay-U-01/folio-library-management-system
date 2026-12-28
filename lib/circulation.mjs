// The same eligibility rule governs checkout, renewal and the reservation queue.
// Ineligible borrowers keep their place but cannot tie up a returned copy.
const queue=`WITH eligible AS (
 SELECT s.member FROM subscriptions s JOIN library_settings cfg ON cfg.library=s.library
 WHERE s.library=? AND s.archived IS NULL
 AND EXISTS(SELECT 1 FROM membership_terms t WHERE t.subscription=s.id AND ? BETWEEN t.start AND t.expiry)
 AND (SELECT expiry FROM membership_terms WHERE subscription=s.id ORDER BY sequence DESC LIMIT 1)
     > date(?, '+' || cfg.warning || ' days')
), waiting AS (
 SELECT r.id,r.book,r.member FROM reservations r JOIN eligible e ON e.member=r.member
 WHERE r.library=? AND r.closed IS NULL
)`;
const freeCopies='b.copies-(SELECT count(*) FROM loans l WHERE l.book=b.id AND l.returned IS NULL)';
const validId=value=>{
  const id=Number(value);
  if(!Number.isSafeInteger(id)||id<=0)throw Error('Choose a valid record.');
  return id;
};

export async function circulation(db,p,library,today){
  const args=[library,today,today,library];
  const stamp=new Date().toISOString();
  if(p.action==='cancelReservation'){
    const result=await db.prepare('UPDATE reservations SET closed=? WHERE library=? AND id=? AND closed IS NULL')
      .bind(stamp,library,validId(p.reservation)).run();
    if(!result.meta.changes)throw Error('Reservation is no longer open.');
    return;
  }
  if(p.action==='renewLoan'){
    const key=crypto.randomUUID(),loan=validId(p.loan);
    if(typeof p.due!=='string')throw Error('Refresh to confirm the due date.');
    const record=db.prepare(queue+`
      INSERT INTO loan_renewals(id,loan,recorded,previousDue,newDue)
      SELECT ?,l.id,?,l.due,date(l.due,'+'||cfg.loanDays||' days')
      FROM loans l JOIN books b ON b.id=l.book JOIN members m ON m.id=l.member
      JOIN library_settings cfg ON cfg.library=b.library JOIN eligible e ON e.member=l.member
      WHERE l.id=? AND b.library=? AND m.library=b.library AND l.returned IS NULL
      AND l.due=? AND l.due>=? AND cfg.loanDays=?
      AND NOT EXISTS (SELECT 1 FROM waiting WHERE book=l.book)`)
      .bind(...args,key,stamp,loan,library,p.due,today,validId(p.loanDays));
    const update=db.prepare(`UPDATE loans SET due=(SELECT newDue FROM loan_renewals WHERE id=?),sent=NULL
      WHERE id=? AND EXISTS(SELECT 1 FROM loan_renewals WHERE id=? AND loan=loans.id)`).bind(key,loan,key);
    const [result]=await db.batch([record,update]);
    if(!result.meta.changes)throw Error('Renewal unavailable. Check the due date, membership, reservations and borrowing rules.');
    return;
  }
  const book=validId(p.book),member=validId(p.member);
  if(!await db.prepare(queue+' SELECT 1 FROM eligible WHERE member=?').bind(...args,member).first())
    throw Error('Membership is inactive, expired, or expiring soon. Enroll or renew in Members before borrowing.');
  const from=` FROM books b JOIN library_settings cfg ON cfg.library=b.library
    JOIN members m ON m.library=b.library JOIN eligible e ON e.member=m.id
    WHERE b.library=? AND b.id=? AND m.id=?
    AND NOT EXISTS(SELECT 1 FROM loans WHERE book=b.id AND member=m.id AND returned IS NULL)`;
  if(p.action==='reserve'){
    const result=await db.prepare(queue+`
      INSERT INTO reservations(library,book,member,requested)
      SELECT b.library,b.id,m.id,?`+from+`
      AND ${freeCopies}<=(SELECT count(*) FROM waiting WHERE book=b.id)
      AND NOT EXISTS(SELECT 1 FROM waiting WHERE book=b.id AND member=m.id)`)
      .bind(...args,stamp,library,book,member).run();
    if(!result.meta.changes)throw Error('Reserve only unavailable titles. Check for an existing loan or reservation.');
    return;
  }
  const issue=db.prepare(queue+`
    INSERT INTO loans(book,member,issued,due,dailyFine)
    SELECT b.id,m.id,?,date(?,'+'||cfg.loanDays||' days'),cfg.dailyFine`+from+`
    AND (? IS NULL OR (cfg.loanDays=? AND cfg.dailyFine=?))
    AND ${freeCopies}>(SELECT count(*) FROM waiting w WHERE w.book=b.id
      AND w.id<coalesce((SELECT id FROM waiting WHERE book=b.id AND member=m.id),9223372036854775807))`)
    .bind(...args,today,today,library,book,member,p.loanDays??null,p.loanDays??null,p.dailyFine??null);
  const fulfill=db.prepare(`UPDATE reservations SET closed=?,fulfilledLoan=(
    SELECT id FROM loans WHERE book=? AND member=? AND returned IS NULL)
    WHERE library=? AND book=? AND member=? AND closed IS NULL AND EXISTS(
    SELECT 1 FROM loans WHERE book=? AND member=? AND returned IS NULL AND issued=?)`)
    .bind(stamp,book,member,library,book,member,book,member,today);
  const [result]=await db.batch([issue,fulfill]);
  if(!result.meta.changes)throw Error('No free copy for this member. Check reservations, existing loans and borrowing rules.');
}
