export const plans = Object.freeze({1:'Monthly',3:'Quarterly',6:'Half-Yearly',12:'Annual'});

export function expiryDate(start, months) {
  if (!Object.hasOwn(plans, months) || !/^\d{4}-\d{2}-\d{2}$/.test(start)) throw Error('Choose a valid plan and date.');
  const original = new Date(start+'T00:00:00Z');
  if (!Number.isFinite(+original) || original.toISOString().slice(0,10)!==start) throw Error('Invalid calendar date.');
  const last = new Date(Date.UTC(original.getUTCFullYear(), original.getUTCMonth()+Number(months)+1, 0));
  last.setUTCDate(Math.min(original.getUTCDate(),last.getUTCDate()));
  return last.toISOString().slice(0,10);
}

export function membershipStatus(expiry,today,warning) {
  if (expiry<today) return 'Expired';
  return (Date.parse(expiry)-Date.parse(today))/86400000<=warning ? 'Expiring Soon' : 'Active';
}
