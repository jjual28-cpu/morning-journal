// node apps-script/test/morning_push_safe.test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'morning_push_safe.gs'), 'utf8');

function load(morningPushImpl, triggers) {
  const logs = [];
  const sleeps = [];
  const ctx = {
    Logger: { log: (m) => logs.push(m) },
    Utilities: { sleep: (ms) => sleeps.push(ms) },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (h) => ({ timeBased: () => ({ everyMinutes: (n) => ({ create: () => triggers.push({ getHandlerFunction: () => h, n }) }) }) }),
    },
    morningPush: morningPushImpl,
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return { ctx, logs, sleeps };
}

let pass = 0;
function t(name, fn) { fn(); pass++; console.log('ok -', name); }

t('성공하면 한 번만 실행', () => {
  let n = 0; const { ctx, sleeps } = load(() => { n++; }, []);
  assert.strictEqual(ctx.morningPushSafe(), true); assert.strictEqual(n, 1); assert.strictEqual(sleeps.length, 0);
});
t('일시 오류 후 재시도 성공', () => {
  let n = 0; const { ctx, sleeps } = load(() => { n++; if (n === 1) throw new Error("We're sorry, a server error occurred. Please wait a bit and try again."); }, []);
  assert.strictEqual(ctx.morningPushSafe(), true); assert.strictEqual(n, 2); assert.deepStrictEqual(sleeps, [15000]);
});
t('일시 오류 2번이면 던지지 않고 false', () => {
  let n = 0; const { ctx } = load(() => { n++; throw new Error("We're sorry, a server error occurred while reading from storage. Error code INTERNAL."); }, []);
  assert.strictEqual(ctx.morningPushSafe(), false); assert.strictEqual(n, 2);
});
t('진짜 오류는 그대로 던짐', () => {
  const { ctx } = load(() => { throw new Error('unauthorized token'); }, []);
  assert.throws(() => ctx.morningPushSafe(), /unauthorized/);
});
t('트리거 교체: 기존 morningPush 지우고 Safe 1개', () => {
  const tr = [{ getHandlerFunction: () => 'morningPush' }, { getHandlerFunction: () => 'exportJournalToObsidian' }, { getHandlerFunction: () => 'morningPushSafe' }];
  const { ctx } = load(() => {}, tr);
  assert.strictEqual(ctx.setupMorningPushSafeTrigger(), 2);
  assert.deepStrictEqual(tr.map((x) => x.getHandlerFunction()), ['exportJournalToObsidian', 'morningPushSafe']);
  assert.strictEqual(tr[1].n, 15);
  ctx.setupMorningPushSafeTrigger();
  assert.strictEqual(tr.filter((x) => x.getHandlerFunction() === 'morningPushSafe').length, 1);
});
console.log(`\n통과 ${pass} · 실패 0`);
