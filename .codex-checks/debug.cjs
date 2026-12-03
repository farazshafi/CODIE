const { chromium }=require('playwright');
const fs=require('fs');
const assert=require('node:assert/strict');
const {sessions,classroom}=JSON.parse(fs.readFileSync('.codex-checks/sessions.json'));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){const end=Date.now()+20000;let val;while(Date.now()<end){val=await fn();if(val)return;await delay(100)}throw Error('Timed out: '+label)}
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});const pages=[];const errors=[];
 try{
 for(const user of sessions){const context=await browser.newContext({viewport:{width:1500,height:950},recordVideo:{dir:'.codex-checks/videos',size:{width:1500,height:950}}});
 await context.route('http://localhost:5000/**',route=>route.continue({url:route.request().url().replace('localhost:5000','localhost:5002')}));
 await context.addInitScript(({user})=>{localStorage.setItem('user-storage',JSON.stringify({state:{user,subscription:null},version:0})); const Native=window.WebSocket;window.WebSocket=class extends Native{constructor(url,protocols){super(String(url).replace('localhost:5000','localhost:5002'),protocols)}}}, {user});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('websocket',ws=>{ws.on('framesent',e=>console.log('SEND',String(e.payload).slice(0,180)));ws.on('framereceived',e=>console.log('RECV',String(e.payload).slice(0,180)))});await page.goto('http://localhost:3000/classrooms/'+classroom._id);pages.push(page);
 await page.locator('.monaco-editor textarea').waitFor({timeout:90000});await until(()=>page.getByText('Connected',{exact:true}).count(),user.name+' connected');
 }
 const [teacher,a,b]=pages;
 const code=page=>page.evaluate(()=>window.monaco.editor.getModels().find(m=>m.uri.scheme!=='inmemory'||true)?.getValue());
 const readOnly=page=>page.evaluate(()=>window.monaco.editor.getEditors()[0].getOption(window.monaco.editor.EditorOption.readOnly));
 const edit=async(page,text)=>{await page.locator('.monaco-editor textarea').focus();await page.keyboard.press('Control+A');await page.keyboard.insertText(text)};
 const all=async(text)=>until(async()=> (await Promise.all(pages.map(code))).every(x=>x===text),'all sessions: '+text);
 await edit(teacher,'// Teacher insertion\nconst total = 1;');await all('// Teacher insertion\nconst total = 1;');
 await edit(teacher,'// Teacher modification\nconst total = 2;');await all('// Teacher modification\nconst total = 2;');
 await teacher.locator('.monaco-editor textarea').focus();await teacher.keyboard.press('Control+A');await teacher.keyboard.press('Backspace');await all('');
 assert.equal(await readOnly(a),true);assert.equal(await readOnly(b),true);
 await teacher.getByLabel('Sync Check Student A editing permission',{exact:true}).selectOption('editor');
 await until(async()=>!(await readOnly(a)),'student A editor granted');
 await edit(a,'// Student A edit');await all('// Student A edit');
 await teacher.getByLabel('Sync Check Student B editing permission',{exact:true}).selectOption('editor');await until(async()=>!(await readOnly(b)),'student B editor granted');
 await edit(b,'// Student B edit');await all('// Student B edit');
 await teacher.getByLabel('Sync Check Student A editing permission',{exact:true}).selectOption('viewer');await until(()=>readOnly(a),'student A revoked');
 await edit(teacher,'// Teacher after revocation');await all('// Teacher after revocation');
 await a.reload();await a.locator('.monaco-editor textarea').waitFor({timeout:60000});await all('// Teacher after revocation');assert.equal(await readOnly(a),true);
 await edit(b,'// Bidirectional synchronization verified');await all('// Bidirectional synchronization verified');
 for(let i=0;i<3;i++)await pages[i].screenshot({path:'.codex-checks/'+['teacher','student-a-viewer','student-b-editor'][i]+'.png'});
 fs.writeFileSync('.codex-checks/browser-result.json',JSON.stringify({passed:true,scenarios:['teacher insertion/modification/deletion','individual grants to two students','student edits reach teacher and other student','revocation remains read only across rerenders','refresh restores code and permission'],errors},null,2));
 console.log('PASS',await Promise.all(pages.map(code)),errors);
 }catch(e){for(let i=0;i<pages.length;i++)await pages[i].screenshot({path:'.codex-checks/failure-'+i+'.png'});console.error(e);console.log('errors',errors);process.exitCode=1}finally{await browser.close()}
})();

