// Render the production classroom route, not just the isolated exam component.
// Next routing and SFU transport use fixtures; Monaco, HTTP and persistence are real.
const { chromium } = require('playwright');
const assert = require('node:assert/strict'), fs = require('fs');
const url = 'http://localhost:5020', checks = [], errors = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(test, label) {
  for (let i = 0; i < 100; i++) { if (await test()) return; await wait(100); }
  throw new Error('Timeout: ' + label);
}
const record = value => { checks.push(value); console.log('PASS:', value); };
(async () => {
  await until(async () => { try { return (await fetch(url + '/test/fixture')).ok; } catch { return false; } }, 'fixture startup');
  const fixture = await (await fetch(url + '/test/fixture')).json();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await context.addInitScript(() => {
    const capture = () => { const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180; return canvas.captureStream(1); };
    navigator.mediaDevices.getDisplayMedia = async () => capture();
    navigator.mediaDevices.getUserMedia = async () => capture();
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.route('**/exam/workspace', async route => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch(), json = await response.json();
      if (json.data?.questions?.[0]) json.data.questions[0].instructions = 'Read two integers and print their sum.\n\n' + Array.from({ length: 80 }, (_, i) => `Description paragraph ${i + 1}. The editor must stay visible beside this long problem.`).join('\n\n');
      await route.fulfill({ response, json });
    });
    await page.goto(url + '/?student=1&shell=1');
    await page.getByRole('button', { name: 'Share screen and camera', exact: true }).click();
    const editor = page.getByTestId('exam-editor'), monaco = editor.locator('.monaco-editor');
    const problem = page.getByTestId('exam-problem-pane');
    await monaco.waitFor({ timeout: 60000 });
    assert.equal(await page.getByRole('button', { name: 'Toggle participants panel' }).getAttribute('aria-expanded'), 'false');
    record('The actual student classroom opens the exam with participants collapsed');

    for (const size of [{ width: 1366, height: 768 }, { width: 1024, height: 768 }, { width: 820, height: 700 }]) {
      await page.setViewportSize(size);
      await until(async () => { const box = await monaco.boundingBox(); return box && box.width > 300 && box.height >= 180; }, 'editor resize');
      const left = await problem.boundingBox(), right = await page.getByTestId('exam-code-pane').boundingBox(), box = await monaco.boundingBox();
      assert.ok(right.x >= left.x + left.width - 1, 'Editor is to the right of the problem');
      assert.ok(right.width > left.width, 'Editor receives the larger pane');
      assert.ok(box.y < 300 && box.y + box.height <= size.height, 'Editor is visible in the initial viewport');
      assert.ok(box.height >= 220, 'Dedicated writing area has usable height');
      const position = box.y;
      await problem.evaluate(element => { element.scrollTop = 500; });
      assert.ok(Math.abs((await monaco.boundingBox()).y - position) < 1, 'Scrolling the problem does not move the editor');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1));
      await page.screenshot({ path: `.codex-checks/exam-experience/layout-${size.width}.png` });
      record(`${size.width}x${size.height}: long problem and usable editor remain side by side without page scrolling`);
    }

    const before = await monaco.boundingBox();
    await page.getByRole('button', { name: 'Collapse test console' }).click();
    await until(async () => (await monaco.boundingBox()).height > before.height + 60, 'expanded writing area');
    await page.getByRole('button', { name: 'Expand test console' }).click();
    const width = (await monaco.boundingBox()).width;
    await page.getByRole('button', { name: 'Toggle participants panel' }).click();
    await page.getByRole('heading', { name: 'Participants', exact: true }).waitFor();
    assert.equal((await monaco.boundingBox()).width, width, 'Participants overlay does not shrink the editor');
    await page.getByRole('button', { name: 'Collapse participants panel' }).click();
    record('Test console can collapse for more writing space; participants open as an overlay');

    await page.setViewportSize({ width: 1366, height: 768 });
    const code = 'const [a,b] = require("fs").readFileSync(0,"utf8").trim().split(" ").map(Number); console.log(a+b);';
    await monaco.click(); await page.keyboard.press('Control+A'); await page.keyboard.insertText(code);
    await until(async () => {
      const response = await fetch(url + '/api/classrooms/' + fixture.id + '/exam/workspace', { headers: { Authorization: 'Bearer ' + fixture.tokens[fixture.studentId] } });
      return (await response.json()).data.answers?.[0] === code;
    }, 'typed code persisted');
    await page.getByRole('button', { name: 'Run Code', exact: true }).click();
    await page.getByText('Public test 1 · Passed', { exact: true }).waitFor({ timeout: 30000 });
    await page.getByRole('button', { name: 'Q2', exact: true }).click();
    await page.getByRole('button', { name: 'Q1', exact: true }).click();
    await until(async () => (await monaco.locator('.view-lines').innerText()).includes('console.log(a+b)'), 'question restored');
    record('Students can type, autosave, run the actual Piston inputs and switch questions in the visible editor');

    await page.setViewportSize({ width: 390, height: 844 });
    await monaco.waitFor();
    const mobile = await monaco.boundingBox();
    assert.ok(mobile.height >= 180 && mobile.y + mobile.height <= 844, 'Phone opens directly to a usable editor');
    const views = page.getByRole('navigation', { name: 'Workspace view' });
    await views.getByRole('button', { name: 'Problem', exact: true }).click();
    await problem.waitFor(); assert.equal(await editor.isVisible(), false);
    await views.getByRole('button', { name: 'Code', exact: true }).click();
    await monaco.waitFor();
    assert.ok((await monaco.locator('.view-lines').innerText()).includes('console.log(a+b)'));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: '.codex-checks/exam-experience/layout-mobile.png' });
    record('Phone Problem/Code tabs keep the editor immediately accessible and preserve the typed solution');
    assert.deepEqual(errors, []);
    fs.writeFileSync('.codex-checks/exam-experience/layout-checks.json', JSON.stringify({ checks, errors }, null, 2));
  } catch (error) {
    await page.screenshot({ path: '.codex-checks/exam-experience/layout-failure.png', fullPage: true });
    fs.writeFileSync('.codex-checks/exam-experience/layout-checks.json', JSON.stringify({ checks, errors, failure: error.stack }, null, 2));
    throw error;
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
