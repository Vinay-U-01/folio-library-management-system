import handler from 'vinext/server/fetch-handler';
import {api,reminders} from '../lib/desk.mjs';
import html from '../public/desk.html?raw';
export default {
 async fetch(request:Request, env:Cloudflare.Env, ctx:ExecutionContext){
 const path=new URL(request.url).pathname;
 if(path==='/')return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}});
 if(path==='/api/desk'){const response=await api(request,env.DB,env);ctx.waitUntil(reminders(env.DB,env));return response}
 return handler.fetch(request,env,ctx);
 },
 async scheduled(_event:unknown,env:Cloudflare.Env,ctx:ExecutionContext){ctx.waitUntil(reminders(env.DB,env))}
};