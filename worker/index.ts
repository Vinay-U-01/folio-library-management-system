import handler from 'vinext/server/fetch-handler';
import {api} from '../lib/desk.mjs';
import {dailyReminders,finishPending} from '../lib/notifications.mjs';
import html from '../public/desk.html?raw';
export default {
 async fetch(request:Request, env:Cloudflare.Env, ctx:ExecutionContext){
 const path=new URL(request.url).pathname;
 if(path==='/'){
   if(request.method==='GET'){
   // Ordinary page loads also wake the timer on hosts that omit Worker cron events.
     ctx.waitUntil(dailyReminders(env.DB).then(()=>finishPending(env.DB)));
   }
   return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
 }
 if(path==='/api/desk'){
   const response=await api(request,env.DB,(env as Cloudflare.Env & {FOLIO_SETUP_KEY?:string}).FOLIO_SETUP_KEY);
   if(response.ok)ctx.waitUntil(finishPending(env.DB));
   return response;
 }
 return handler.fetch(request,env,ctx);
 },
 async scheduled(_event:unknown,env:Cloudflare.Env,ctx:ExecutionContext){ctx.waitUntil(dailyReminders(env.DB).then(()=>finishPending(env.DB)))}
};