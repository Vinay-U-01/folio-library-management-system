import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync,readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { api } from '../lib/desk.mjs';
import {dailyReminders,advanceDelivery} from '../lib/notifications.mjs';
const dir=new URL('../.sites-runtime/',import.meta.url);
mkdirSync(dir,{recursive:true});
const databasePath=process.env.FOLIO_DB||fileURLToPath(new URL('folio.sqlite',dir));
const sqlite=new DatabaseSync(databasePath);
sqlite.exec(readFileSync(new URL('../db/local.sql',import.meta.url),'utf8'));
for(const [table,migration] of [['subscriptions','0001_membership_management'],['email_activity','0002_simulated_email_activity'],['owners','0003_owner_libraries'],['fine_payments','0004_library_operations'],['activity_log','0005_circulation_history']]){
 const exists=()=>sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table);
 if(exists())continue;
 sqlite.prepare('VACUUM INTO ?').run(databasePath+'.before-'+migration+'-'+Date.now()+'.sqlite');
 // Older standalone databases used inline UNIQUE constraints instead of named indexes.
 const rebuild=table==='owners' && sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name='sqlite_autoindex_members_1'").get();
 if(rebuild)sqlite.exec('PRAGMA foreign_keys=OFF');
 sqlite.exec('BEGIN IMMEDIATE');
 try{
   if(rebuild&&!exists()){
     sqlite.exec(`CREATE TABLE books_copy AS SELECT * FROM books;
       CREATE TABLE members_copy AS SELECT * FROM members;
       DROP TABLE books;
       DROP TABLE members;`);
     const initial=readFileSync(new URL('../drizzle/0000_lush_kang.sql',import.meta.url),'utf8');
     sqlite.exec(initial.replace(/CREATE TABLE \`loans\`[\s\S]*?;/,''));
     sqlite.exec(`INSERT INTO books SELECT * FROM books_copy;
       INSERT INTO members SELECT * FROM members_copy;
       DROP TABLE books_copy;
       DROP TABLE members_copy;`);
   }
   if(!exists())sqlite.exec(readFileSync(new URL('../drizzle/'+migration+'.sql',import.meta.url),'utf8'));
   if(sqlite.prepare('PRAGMA foreign_key_check').get())throw Error('Migration failed integrity check.');
   sqlite.exec('COMMIT');
 }catch(error){sqlite.exec('ROLLBACK');throw error}finally{sqlite.exec('PRAGMA foreign_keys=ON')}
}
function prepare(sql,params=[]){const statement=sqlite.prepare(sql);return {bind:(...p)=>prepare(sql,p),run:()=>/^SELECT\b/i.test(sql)?{results:statement.all(...params)}:{meta:statement.run(...params)},all:()=>({results:statement.all(...params)}),first:()=>statement.get(...params)}}
const db={prepare,batch(statements){sqlite.exec('BEGIN IMMEDIATE');try{const results=statements.map(s=>s.run());sqlite.exec('COMMIT');return results}catch(e){sqlite.exec('ROLLBACK');throw e}}};

const assets={'/':['desk.html','text/html'],'/desk.js':['desk.js','text/javascript'],'/desk.css':['desk.css','text/css']};
const port=Number(process.env.PORT||4173);
http.createServer(async(req,res)=>{try{const allowedHosts=['127.0.0.1:'+port,'localhost:'+port];
if(!allowedHosts.includes(req.headers.host)){res.writeHead(400);res.end('Invalid host');return}
const url=new URL(req.url,'http://'+req.headers.host);
if(url.pathname==='/api/desk'){let body='';req.setEncoding('utf8');for await(const chunk of req){body+=chunk;if(body.length>16*1024*1024){res.writeHead(413);res.end();return}}
const request=new Request(url,{method:req.method,headers:req.headers,...(req.method==='POST'?{body}:{})});
const result=await api(request,db,process.env.FOLIO_SETUP_KEY);res.writeHead(result.status,Object.fromEntries(result.headers));res.end(await result.text());return}
const asset=assets[url.pathname];if(!Array.isArray(asset)){res.writeHead(404);res.end();return}
res.setHeader('Content-Type',asset[1]+'; charset=utf-8');res.end(readFileSync(new URL('../public/'+asset[0],import.meta.url)));
}catch(e){console.error(e.message);res.writeHead(500);res.end('Request failed')}}).listen(port,'127.0.0.1',()=>console.log('Folio is available at http://127.0.0.1:'+port));
const dailyCheck=()=>dailyReminders(db).catch(e=>console.error('Reminder check failed:',e.message));
dailyCheck();setInterval(dailyCheck,60000);
setInterval(()=>advanceDelivery(db).catch(e=>console.error('Simulation failed:',e.message)),2500);
