const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('fs');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.stack||e.message));
 await page.addInitScript(()=>{const capture=()=>{const c=document.createElement('canvas');c.width=640;c.height=360;c.getContext('2d').fillRect(0,0,640,360);return c.captureStream(1);};navigator.mediaDevices.getDisplayMedia=async()=>capture();navigator.mediaDevices.getUserMedia=async()=>capture();});
 try{
  await page.goto('http://localhost:5020/?shell=1&student=1&lifecycle=1');await page.getByRole('button',{name:'Share screen and camera',exact:true}).click();await page.getByTestId('exam-editor').locator('.monaco-editor').click();await page.keyboard.press('Control+A');await page.keyboard.insertText('function add(a,b) { return a+b; }');
  await page.getByRole('button',{name:'Submit Solution',exact:true}).click();await page.getByText('Hidden tests: 1/1 passed',{exact:true}).waitFor({timeout:20000});
  await page.getByRole('button',{name:'Public test cases',exact:true}).click();await page.getByText(/Public test 1.*Passed/).waitFor();assert.equal(await page.getByText('Not run',{exact:true}).count(),0);
  await page.reload();await page.getByRole('button',{name:'Share screen and camera',exact:true}).click();await page.getByText(/Public test 1.*Passed/).waitFor({timeout:15000});assert.deepEqual(errors,[]);
  console.log('PASS: Submitting without Run Code populates public statuses and persists them across refresh');
  fs.writeFileSync('artifacts/function-evaluation/public-submission.json',JSON.stringify({checks:['Submitting without Run Code populates public statuses and persists them across refresh'],errors},null,2));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
