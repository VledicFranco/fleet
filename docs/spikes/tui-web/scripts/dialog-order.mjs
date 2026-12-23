// When does the real Claude Code draw a permission's dialog against its hooks, and where does an Enter pressed beside it go?
// No login and no tokens: a mock API on loopback, a home and a config folder of its own that are empty, a dummy key.
//   node dialog-order.mjs <claude binary> <folder for its temp folder> <hook held> <ms held> [type: paste and Enter while it is held]
//   SUM=1 PASTE=pre|none REL=drawn|hook EA=<ms> node dialog-order.mjs <claude> <folder> PreToolUse 300
//     one Enter, EA ms after the dialog was drawn (or after PermissionRequest's hook came); PASTE=pre pastes words when PreToolUse's hook
//     comes, so before there is a dialog. «prompt taken» in its RESULT: the UserPromptSubmit hook came with those words.
// Git Bash is looked for where CLAUDE_CODE_GIT_BASH_PATH says, else in its usual folder. Exits 1 if it failed, if the Claude Code it started
// still runs, or if its temp folder is left.
// Results: ../results/2026-12-22-dialog-order.md. Run on Windows only; how it ends was rewritten after those runs.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const require=createRequire(new URL('../../../../packages/terminal/package.json',import.meta.url)); const pty=require('node-pty'); const {Terminal}=require('@xterm/headless');
const [bin,base,holdEv,holdMs='3000',typeIt='']=process.argv.slice(2);
const T0=Date.now(); const log=(...a)=>console.log(String(Date.now()-T0).padStart(6),...a); const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let p=null,gone=null,failed=false; const dir=fs.mkdtempSync(path.join(base,'cc-order-'));
async function measure(){
const home=path.join(dir,'home'),conf=path.join(dir,'conf'),cwd=path.join(dir,'proj'); for(const d of [home,conf,cwd])fs.mkdirSync(d);
const key='dummy-'.padEnd(40,'0'); const cw=cwd.replaceAll('\\','/');
fs.writeFileSync(path.join(conf,'.claude.json'),JSON.stringify({hasCompletedOnboarding:true,lastOnboardingVersion:'9.9.9',theme:'dark',customApiKeyResponses:{approved:[key.slice(-20)],rejected:[]},projects:{[cw]:{hasTrustDialogAccepted:true,hasCompletedProjectOnboarding:true},[cwd]:{hasTrustDialogAccepted:true}}}));
const sse=(res,evs)=>{res.writeHead(200,{'content-type':'text/event-stream'});for(const e of evs)res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);res.end();};
let secondTaken=false;
const srv=http.createServer((q,r)=>{let b='';q.on('data',c=>b+=c);q.on('end',()=>{
  if(q.url.startsWith('/hook')){const h=JSON.parse(b||'{}').hook_event_name;const ms=h===holdEv?Number(holdMs):0;if(h==='UserPromptSubmit'&&b.includes('second words'))secondTaken=true;log('hook in ',h,ms?`(held ${ms})`:'');if(h==='PreToolUse'&&process.env.PASTE==='pre'){p.write('\x1b[200~second words\x1b[201~');log('paste');} if(h==='PermissionRequest'&&process.env.REL==='hook')setTimeout(enter,EA); if(ms&&typeIt&&!typed){typed=true;setTimeout(()=>{p.write('\x1b[200~second words\x1b[201~');log('paste');},300);setTimeout(()=>{p.write('\r');log('ENTER; dialog on screen:',dlg());},900);}
    setTimeout(()=>{log('hook out',h,'dialog on screen:',dlg());r.writeHead(200,{'content-type':'application/json'});r.end('{}');},ms);return;}
  if(!q.url.includes('/messages')||q.url.includes('count_tokens')){r.writeHead(q.url.includes('count')?200:404,{'content-type':'application/json'});r.end('{"input_tokens":10}');return;}
  const j=JSON.parse(b);const last=j.messages.at(-1);const s=JSON.stringify(j.messages);const tools=(j.tools??[]).map(t=>t.name);
  const m={type:'message_start',message:{id:'msg_'+Date.now(),type:'message',role:'assistant',model:j.model,content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:10,output_tokens:1}}};
  const use=tools.includes('Write')&&s.includes('first words')&&!s.includes('tool_result');
  if(tools.includes('Write'))log('api: main call;',use?'answers Write':'answers text','| last has second words:',s.includes('second words'));
  const block=use?[{type:'content_block_start',index:0,content_block:{type:'tool_use',id:'toolu_1'+Date.now(),name:'Write',input:{}}},{type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:JSON.stringify({file_path:path.join(cwd,'x.txt'),content:'ok'})}}]:[{type:'content_block_start',index:0,content_block:{type:'text',text:''}},{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'Done.'}}];
  const evs=[m,...block,{type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:use?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:5}},{type:'message_stop'}];
  if(j.stream)sse(r,evs);else{r.writeHead(200,{'content-type':'application/json'});r.end(JSON.stringify({...m.message,content:[{type:'text',text:'x'}],stop_reason:'end_turn'}));}
});}); let typed=false;const EA=Number(process.env.EA??0);let sent=null;const enter=()=>{if(sent!==null)return;sent=Date.now();const d=dlg();p.write('\r');log('ENTER; dialog on screen:',d,'drawn for',drawnAt?Date.now()-drawnAt:'-');};let drawnAt=0;
await new Promise(d=>srv.listen(0,'127.0.0.1',d)); const port=srv.address().port;
const hooks={};for(const ev of ['UserPromptSubmit','PreToolUse','PermissionRequest','PostToolUse','Stop'])hooks[ev]=[{hooks:[{type:'http',url:`http://127.0.0.1:${port}/hook`,timeout:Number(process.env.HT??5)}]}];
const set=path.join(dir,'set.json');fs.writeFileSync(set,JSON.stringify({hooks}));
const env={};for(const k of ['PATH','Path','SystemRoot','SYSTEMROOT','ComSpec','COMSPEC','PATHEXT','WINDIR','windir','TEMP','TMP','ProgramFiles','PROGRAMFILES','NUMBER_OF_PROCESSORS'])if(process.env[k])env[k]=process.env[k];
Object.assign(env,{HOME:home,USERPROFILE:home,APPDATA:path.join(home,'a'),LOCALAPPDATA:path.join(home,'l'),CLAUDE_CONFIG_DIR:conf,ANTHROPIC_BASE_URL:`http://127.0.0.1:${port}`,ANTHROPIC_API_KEY:key,CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',DISABLE_AUTOUPDATER:'1',DISABLE_TELEMETRY:'1',CLAUDE_CODE_GIT_BASH_PATH:process.env.CLAUDE_CODE_GIT_BASH_PATH||'C:\\Program Files\\Git\\bin\\bash.exe'});
const t=new Terminal({cols:110,rows:40,allowProposedApi:true});p=pty.spawn(bin,['--settings',set,'--model','claude-sonnet-5-6','--permission-mode','default'],{name:'xterm-256color',cols:110,rows:40,cwd,env});
const scr=()=>{const b=t.buffer.active;let o='';for(let i=0;i<t.rows;i++)o+=(b.getLine(b.viewportY+i)?.translateToString(true)??'')+'\n';return o;};
const dlg=()=>/Do you want to/.test(scr()); let was=false;
p.onData(d=>t.write(d,()=>{const n=dlg();if(n!==was){was=n;if(n&&!drawnAt){drawnAt=Date.now();if(process.env.REL==='drawn')setTimeout(enter,EA);}log(n?'*** DIALOG DRAWN':'*** dialog gone');}}));p.onExit(e=>{gone=e;log('exit',e.exitCode);});
for(let i=0;i<150&&!/for shortcuts|auto mode|❯/.test(scr());i++)await sleep(100); await sleep(1500);
if(process.env.SHOW)console.log(scr());
if(/API key|trust|theme/i.test(scr())){console.log(scr());}
p.write('\x1b[200~first words\x1b[201~');await sleep(500);p.write('\r');log('first prompt sent');
await sleep(Number(holdMs)+4500);if(process.env.SUM)console.log('RESULT Enter',fs.existsSync(path.join(cwd,'x.txt'))?'ANSWERED THE DIALOG (file written)':'did not answer it','| prompt taken:',secondTaken,'| dialog still open:',dlg());else console.log(scr().split('\n').filter(l=>l.trim()).slice(-22).join('\n'));
log('file written:',fs.existsSync(path.join(cwd,'x.txt')));
}
// The Claude Code started above, by its exact pid: does it still run?
const runs=()=>{if(!p||gone)return false;try{process.kill(p.pid,0);return true;}catch(e){return e.code!=='ESRCH';}};
const runsAfter=async ms=>{for(const end=Date.now()+ms;runs();await sleep(100))if(Date.now()>end)return true;return false;};
// A throw in a callback (the server's, the terminal's) goes through the `finally` too.
const broken=new Promise((_,no)=>process.on('uncaughtException',e=>{failed=true;console.error(e);no(e);}));
try{await Promise.race([measure(),broken]);}
catch(e){if(!failed)console.error(e);failed=true;}
finally{
  for(let i=0;i<2&&runs();i++){try{p.write('\x03');}catch{}await sleep(300);}
  let left=await runsAfter(5000);
  if(left&&runs()){try{process.kill(p.pid,'SIGKILL');}catch{}left=await runsAfter(5000);}
  if(p)log(left?'STILL RUNNING, its folder kept:':'ended','pid',p.pid);
  if(!left)try{fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}catch(e){failed=true;console.error('its folder is left:',e.message);}
  process.exit(left||failed?1:0);
}
