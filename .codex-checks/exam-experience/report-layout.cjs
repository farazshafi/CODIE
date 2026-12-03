const { chromium } = require('playwright');
const assert = require('node:assert/strict'), fs = require('fs');
const url = 'http://localhost:5020', checks = [], errors = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(test, label) { for (let i = 0; i < 100; i++) { if (await test()) return; await wait(100); } throw Error('Timeout ' + label); }
const record = message => { checks.push(message); console.log('PASS:', message); };
(async () => {
  await until(async () => { try { return (await fetch(url + '/test/fixture')).ok; } catch { return false; } }, 'fixture startup');
  const fixture = await (await fetch(url + '/test/fixture')).json();
  const code = '// Submitted report code\nfunction solve(value) {\n  return value * 2;\n}\nconsole.log(solve(7));';
  const api = url + '/api/classrooms/' + fixture.id + '/exam/workspace';
  const request = async (path, body) => {
    const response = await fetch(api + path, { method: path === '/answer' ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + fixture.tokens[fixture.studentId] }, body: JSON.stringify(body) });
    assert.equal(response.status, 200); return response.json();
  };
  const stateResponse = await fetch(api, {headers:{Authorization:'Bearer '+fixture.tokens[fixture.studentId]}});
  const state=(await stateResponse.json()).data;
  if(!state.submittedAt) { await request('/answer', { index: 2, code, revision: state.revision }); await request('/submit', {}); }
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const student = await context.newPage();
  for (const page of [student]) page.on('pageerror', error => errors.push(error.message));
  // Separate sessions prevent the teacher's auth storage from replacing the student's.
  const teacherContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const teacherPage = await teacherContext.newPage(); teacherPage.on('pageerror', error => errors.push(error.message));
  try {
    await student.goto(url + '/?student=1&shell=1');
    const submitted = student.getByTestId('submitted-code');
    await submitted.locator('.monaco-editor').waitFor({ timeout: 45000 });
    await until(async () => (await submitted.locator('.view-lines').innerText()).replace(/\s+/g, ' ').includes('Submitted report code'), 'student code rendered');
    const desktop = await submitted.boundingBox();
    assert.ok(desktop.height >= 300 && desktop.y < 768 - 200);
    await submitted.locator('.monaco-editor').click(); await student.keyboard.insertText('must_not_edit');
    assert.ok(!(await submitted.locator('.view-lines').innerText()).includes('must_not_edit'));
    await student.screenshot({ path: '.codex-checks/exam-experience/report-student-code.png' });
    record('Student results select the submitted question and show immutable code beside evaluation');

    await teacherPage.goto(url + '/?shell=1');
    await teacherPage.getByRole('button', { name: 'Inspect Aisha Rahman', exact: true }).click();
    const dialog = teacherPage.getByRole('dialog'), reviewed = dialog.getByTestId('submitted-code');
    await reviewed.locator('.monaco-editor').waitFor({ timeout: 45000 });
    await until(async () => (await reviewed.locator('.view-lines').innerText()).replace(/\s+/g, ' ').includes('Submitted report code'), 'review code rendered');
    assert.ok((await reviewed.boundingBox()).height >= 300);
    assert.equal(await dialog.getByLabel('Question to review').inputValue(), '2');
    await dialog.getByLabel('Question to review').selectOption('0');
    await dialog.getByText('No code was submitted for this question.', { exact: true }).waitFor();
    await dialog.getByLabel('Question to review').selectOption('2');
    await reviewed.locator('.monaco-editor').waitFor();
    await until(async () => (await reviewed.locator('.view-lines').innerText()).replace(/\s+/g, ' ').includes('Submitted report code'), 'review code rendered');
    await dialog.evaluate(element => { element.scrollTop = 0; });
    await teacherPage.screenshot({ path: '.codex-checks/exam-experience/report-teacher-code.png' });
    record('Teacher inspection shows the same code, keeps review/question selection synchronized, and handles empty submissions');

    await student.setViewportSize({ width: 390, height: 844 });
    await until(async () => (await submitted.boundingBox()).width < 390, 'mobile code resize');
    const mobile = await submitted.boundingBox();
    assert.ok(mobile.height >= 300 && mobile.y < 844 - 160, 'Submitted code appears before problem/results on phones');
    assert.ok(await student.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await student.screenshot({ path: '.codex-checks/exam-experience/report-student-code-mobile.png' });
    await teacherPage.setViewportSize({ width: 390, height: 844 });
    await until(async () => (await reviewed.boundingBox()).width < 390, 'mobile dialog resize');
    assert.ok((await reviewed.boundingBox()).height >= 300, 'Teacher dialog cannot collapse the code area');
    assert.ok(await teacherPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await dialog.evaluate(element => { element.scrollTop = 0; });
    await teacherPage.screenshot({ path: '.codex-checks/exam-experience/report-teacher-code-mobile.png' });
    record('Both reports retain a usable code pane on phones without horizontal page overflow');
    assert.deepEqual(errors, []);
    fs.writeFileSync('.codex-checks/exam-experience/report-layout-checks.json', JSON.stringify({ checks, errors }, null, 2));
  } catch (error) {
    await student.screenshot({ path: '.codex-checks/exam-experience/report-code-failure.png', fullPage: true });
    fs.writeFileSync('.codex-checks/exam-experience/report-layout-checks.json', JSON.stringify({ checks, errors, failure: error.stack }, null, 2)); throw error;
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
