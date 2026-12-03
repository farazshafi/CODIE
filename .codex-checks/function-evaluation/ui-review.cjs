const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),{createRequire}=require('module');
(async()=>{
 const esbuild=createRequire(require.resolve('../../server/node_modules/tsx/package.json'))('esbuild');
 await esbuild.build({entryPoints:[path.join(__dirname,'buttons.tsx')],outfile:path.join(__dirname,'buttons.js'),bundle:true,platform:'browser',jsx:'automatic',tsconfig:path.resolve('client/tsconfig.json'),nodePaths:[path.resolve('client/node_modules')]});
 fs.writeFileSync(path.join(__dirname,'buttons.html'),'<link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/buttons.js"></script>');
 const browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1280,height:720}});
 try{
  await page.goto('http://localhost:5020/buttons.html');
  for(const name of ['Create and enter','Cancel','Inspect']){const color=await page.getByRole('button',{name,exact:true}).evaluate(el=>({text:getComputedStyle(el).color,bg:getComputedStyle(el).backgroundColor}));assert.equal(color.text,'rgb(255, 255, 255)');assert.notEqual(color.bg,color.text);}
  await page.screenshot({path:'artifacts/function-evaluation/buttons.png'});
  await page.goto('http://localhost:5020/?shell=1');await page.getByRole('button',{name:/^(Monitor|Inspect) Omar Hassan$/}).waitFor();
  const fixture=await(await fetch('http://localhost:5020/test/fixture')).json();await fetch('http://localhost:5020/api/classrooms/'+fixture.id+'/exam/workspace/finish',{method:'POST',headers:{Authorization:'Bearer '+fixture.tokens[fixture.teacherId]}});
  await page.getByRole('button',{name:'Inspect Omar Hassan',exact:true}).click();
  const modal=page.getByRole('dialog');await modal.waitFor();
  assert.ok(await modal.evaluate(el=>el.scrollHeight>el.clientHeight));await modal.evaluate(el=>el.scrollTop=el.scrollHeight);assert.ok(await modal.evaluate(el=>el.scrollTop>100));
  await page.getByRole('heading',{name:'Monitoring interruptions',exact:true}).scrollIntoViewIfNeeded();assert.ok(await page.getByRole('heading',{name:'Monitoring interruptions',exact:true}).isVisible());
  await modal.evaluate(el=>el.scrollTop=0);const summary=page.locator('summary').filter({hasText:'Public test results'}).first();await summary.scrollIntoViewIfNeeded();await summary.click();assert.equal(await summary.evaluate(el=>el.parentElement.open),true);await summary.click();assert.equal(await summary.evaluate(el=>el.parentElement.open),false);
  await page.getByText('View plain text code',{exact:true}).click();assert.ok(await page.locator('section[aria-label="Submitted solution"] details pre').isVisible());
  await modal.evaluate(el=>el.scrollTop=0);await page.screenshot({path:'artifacts/function-evaluation/inspect-scroll.png'});
  await page.setViewportSize({width:390,height:844});assert.ok(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth+1));await page.waitForFunction(()=>{const r=document.querySelector('[role="dialog"]').getBoundingClientRect();return r.x>=0&&r.right<=innerWidth+1;},{},{timeout:5000});const bounds=await modal.boundingBox();assert.ok(bounds.x>=0&&bounds.x+bounds.width<=391,JSON.stringify(bounds));await modal.evaluate(el=>el.scrollTop=el.scrollHeight);assert.ok(await modal.evaluate(el=>el.scrollTop>100));
  await page.screenshot({path:'artifacts/function-evaluation/inspect-mobile.png'});
  console.log('PASS: Shared button contrast, desktop/mobile modal scrolling, collapsible tests, and full code access');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
