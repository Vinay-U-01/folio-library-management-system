export const passwordHint='Use at least 8 characters, including an uppercase letter, a lowercase letter, a number and a special character (e.g. !, @, #).';
export const mismatchMessage='Passwords must match.';

export const passwordRules=[
  {label:'At least 8 characters',test:value=>Array.from(value).length>=8,error:'Use at least 8 characters.'},
  {label:'One uppercase letter',test:value=>/\p{Lu}/u.test(value),error:'Include an uppercase letter.'},
  {label:'One lowercase letter',test:value=>/\p{Ll}/u.test(value),error:'Include a lowercase letter.'},
  {label:'One number',test:value=>/\p{Nd}/u.test(value),error:'Include a number.'},
  {label:'One symbol (!, @, #)',test:value=>/[\p{P}\p{S}]/u.test(value),error:'Include a special character such as !, @ or #.'}
];

export function passwordError(value){
  return passwordRules.find(rule=>!rule.test(value))?.error??'';
}
