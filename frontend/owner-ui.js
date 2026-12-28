import {passwordRules,passwordError,passwordHint,mismatchMessage} from '../lib/password-rules.mjs';

const panel=document.querySelector('#account');
const desk=document.querySelector('main');
const header=document.querySelector('header');
const content=panel.querySelector('.account-content');
const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('folio-account'):null;
let activeLibrary;
let recoveryVisible=false;
const routes=['Login','Register','Recover','LibrarySetup'];
const route=()=>routes.find(page=>location.hash==='#'+page)||'Login';

function requiredField(name,title,attributes,showToggle=false,placeholder=title){
  const input=`<input name="${name}" placeholder="${placeholder}" required ${attributes}>`;
  const control=showToggle?`<span class="password-wrap">${input}
    <button type="button" class="reveal" aria-label="Show ${title.toLowerCase()}">Show</button></span>`:input;
  return `<label><span>${title}<span class="required-marker" aria-hidden="true"> *</span></span>${control}</label>`;
}

function passwordChecklist(){
  const labels=[...passwordRules.map(rule=>rule.label),'Passwords match'];
  return '<ul id="password-hint" class="password-checklist" aria-label="Password requirements" aria-live="polite">'+
    labels.map(label=>'<li><span class="rule-icon" role="img" aria-label="Pending"></span>'+label+'</li>').join('')+'</ul>';
}

function showForm(){
  if(activeLibrary||recoveryVisible)return;
  panel.hidden=false;
  window.scrollTo(0,0);
  const page=route();
  const setup=page==='LibrarySetup';
  const register=page==='Register'||setup;
  const reset=page==='Recover';
  const heading=setup?'Set up your original library':register?'Register your library':reset?'Reset password':'Welcome back';
  document.title=heading+' · Folio';
  const password=(name,label,autocomplete)=>requiredField(name,label,
    `type="password" autocomplete="${autocomplete}" maxlength="256" ${autocomplete==='new-password'?'minlength="8" aria-describedby="password-hint"':''}`,true);
  content.innerHTML=`<h1>${heading}</h1>
    <p>${setup?'Enter your Plan Settings passphrase and create an owner login for your existing records.':register?'Set up your owner and librarian account.':reset?'Use the recovery code you saved for this library.':'Log in to manage your library.'}</p>
    <form id="owner-form">
      ${setup?requiredField('claim','Plan Settings passphrase','type="password" autocomplete="off"'):''}
      ${register?`<div class="account-pair">
        ${requiredField('libraryName','Library name','autocomplete="organization" maxlength="200"')}
        ${requiredField('name',setup?'Full name':'librarian Full Name','autocomplete="name" maxlength="200"',false,setup?undefined:'Enter librarian Full Name')}
      </div>
      ${requiredField('address','Library address','autocomplete="street-address" maxlength="500"')}
      ${requiredField('mobile','Mobile number','autocomplete="tel-national" type="tel" inputmode="numeric" pattern="[0-9]{10}" title="Enter a 10-digit mobile number" maxlength="10"')}`:''}
      ${requiredField('email','Email address','type="email" autocomplete="username" maxlength="200"')}
      ${reset?requiredField('recovery','Recovery code','autocomplete="off"'):''}
      ${register?`<div class="account-pair registration-passwords">
        ${password('password','Password','new-password')}
        ${passwordChecklist()}
        ${password('confirm','Confirm password','new-password')}
      </div>`:reset?`<div class="account-pair">
        ${password('password','New password','new-password')}
        ${password('confirm','Confirm password','new-password')}
      </div><small id="password-hint">${passwordHint}</small>`:password('password','Password','current-password')}
      ${register||reset?'':`<div class="login-options"><label><input type="checkbox" name="remember"> Remember me</label><a href="#Recover">Forgot password?</a></div>`}
      <div class="account-error" role="alert"></div>
      <button class="primary" type="submit">${setup?'Set up owner access':register?'Register library':reset?'Reset password':'Log in'}</button>
    </form>
    <div class="account-switch">${register||reset?'Already have an account? <a href="#Login">Log in</a>':'New to Folio? <a href="#Register">Register your library</a>'}</div>`;
  const form=content.querySelector('form');
  if(register||reset){
    const {password,confirm}=form.elements;
    const checks=form.querySelectorAll('.password-checklist li');
    const validatePasswords=()=>{
      password.setCustomValidity(password.value?passwordError(password.value):'');
      const mismatch=confirm.value!==''&&confirm.value!==password.value;
      confirm.setCustomValidity(mismatch?mismatchMessage:'');
      checks.forEach((item,index)=>{
        const rule=passwordRules[index];
        const met=rule?rule.test(password.value):confirm.value!==''&&!mismatch;
        if(item.classList.contains('met')===met)return;
        item.classList.toggle('met',met);
        item.querySelector('.rule-icon').setAttribute('aria-label',met?'Met':'Pending');
      });
      form.querySelector('.account-error').textContent=mismatch?mismatchMessage:'';
    };
    password.oninput=confirm.oninput=validatePasswords;
    validatePasswords();
  }
  if(register){
    const {mobile,email}=form.elements;
    mobile.oninput=()=>{
      const digits=mobile.value.replace(/\D/g,'');
      if(digits!==mobile.value){
        const caret=mobile.value.slice(0,mobile.selectionStart).replace(/\D/g,'').length;
        mobile.value=digits;
        mobile.setSelectionRange(caret,caret);
      }
    };
    mobile.onpaste=event=>{
      // Remove separators before the browser applies maxlength to the pasted text.
      const digits=event.clipboardData.getData('text').replace(/\D/g,'');
      const space=mobile.maxLength-mobile.value.length+mobile.selectionEnd-mobile.selectionStart;
      event.preventDefault();
      if(digits)mobile.setRangeText(digits.slice(0,space),mobile.selectionStart,mobile.selectionEnd,'end');
    };
    email.pattern='[^@]+@[^@]+[.][^@]+';
    email.title='Enter an email address such as name@example.com';
  }
  for(const button of form.querySelectorAll('.reveal')){
    button.onclick=()=>{
      const input=button.previousElementSibling;
      input.type=input.type==='password'?'text':'password';
      button.textContent=input.type==='password'?'Show':'Hide';
      button.setAttribute('aria-label',button.textContent+' '+input.placeholder.toLowerCase());
    };
  }
  form.onsubmit=async event=>{
    event.preventDefault();
    const submit=form.querySelector('[type=submit]');
    if(submit.disabled)return;
    submit.disabled=true;
    const error=form.querySelector('[role=alert]');
    error.textContent='';
    try{
      const payload=Object.fromEntries(new FormData(form));
      if(setup&&!payload.claim?.trim())throw Error('Enter the existing library passphrase.');
      const result=await accountRequest({action:register?'register':reset?'resetPassword':'login',...payload});
      channel?.postMessage('changed');
      if(!result.recovery)return enterDesk();
      recoveryVisible=true;
      content.innerHTML='<h1>Save your recovery code</h1><p>Keep this code somewhere private. You’ll need it to reset your password. It’s shown only once.</p><code></code><button class="primary">Open library</button>';
      content.querySelector('code').textContent=result.recovery;
      content.querySelector('button').onclick=enterDesk;
    }catch(e){error.textContent=e.message;submit.disabled=false}
  };
}
function enterDesk(){location.replace(location.pathname+location.search+'#Dashboard');location.reload()}
async function accountRequest(payload){
  const response=await fetch('/api/desk',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'Please log in again.');
  return result;
}
export function setupAccount(){
  panel.querySelector('.account-brand').append(document.querySelector('.brand').cloneNode(true));
  panel.querySelector('.account-brand a').href='#Login';
  panel.querySelector('.account-brand span').removeAttribute('id');
  panel.querySelector('.account-art').append(document.querySelector('.hero .art').cloneNode(true));
  window.addEventListener('hashchange',showForm);
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
  if(channel)channel.onmessage=()=>location.reload();
  document.querySelector('#logout').onclick=async()=>{
    try{
      await accountRequest({action:'logout'});
      channel?.postMessage('changed');
      location.replace('/#Login');
      location.reload();
    }catch(e){document.querySelector('#toast').textContent=e.message}
  };
}
export function displayOwner(owner){
  if(activeLibrary&&activeLibrary!==owner.library)return location.reload();
  activeLibrary=owner.library;
  panel.hidden=true;
  header.hidden=desk.hidden=false;
  document.querySelector('.profile b').textContent=owner.name.split(/\s+/).slice(0,2).map(part=>part[0]).join('').toUpperCase();
  document.querySelector('#library-name').textContent=owner.libraryName;
  document.querySelector('#owner-name').textContent=owner.name;
  document.title=owner.libraryName+' · Folio';
}
export async function deskRequest(url,options={}){
  const response=await fetch(url,{...options,headers:{...options.headers,...(activeLibrary?{'X-Folio-Library':activeLibrary}:{})}});
  if(response.status===409||response.status===401&&activeLibrary){
    document.body.hidden=true;
    location.reload();
    throw Error('Please log in again.');
  }
  if(response.status===401){
    showForm();
    return null;
  }
  return response;
}
export function needsLogin(){return !panel.hidden}

