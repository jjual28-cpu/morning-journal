// Node test harness for apps-script/obsidian_export.gs (no npm deps)
// Run: node "apps-script/test/obsidian_export.test.js"
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const GS_PATH = path.join(__dirname, '..', 'obsidian_export.gs');
const GS_CODE = fs.readFileSync(GS_PATH, 'utf8');
const JOURNAL_ID = 'JOURNAL_SHEET';
const BUDGET_ID = 'BUDGET_SHEET';

// ---------------- Mocks ----------------
let idSeq = 0;
const blobCalls = { n: 0 };
class MockFile {
  constructor(name, content, mime) {
    this.id = 'f' + (++idSeq); this.name = name; this.content = content; this.mime = mime;
    this.trashed = false; this.setCount = 0;
  }
  getName() { return this.name; }
  isTrashed() { return this.trashed; }
  getBlob() { blobCalls.n++; const c = this.content; return { getDataAsString: (cs) => { if (cs !== 'UTF-8') throw new Error('expected UTF-8'); return c; } }; }
  setContent(c) { this.content = c; this.setCount++; return this; }
  setTrashed() { throw new Error('test: file deletion/trash is forbidden'); }
}
function iter(arr) { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; }
class MockFolder {
  constructor(name) { this.id = 'd' + (++idSeq); this.name = name; this.folders = []; this.files = []; this.trashed = false; }
  getName() { return this.name; }
  isTrashed() { return this.trashed; }
  getFoldersByName(n) { return iter(this.folders.filter(f => f.name === n)); }
  getFilesByName(n) { return iter(this.files.filter(f => f.name === n)); }
  getFiles() { return iter(this.files.slice()); }
  createFolder(n) { const f = new MockFolder(n); this.folders.push(f); return f; }
  createFile(n, c, m) { const f = new MockFile(n, c, m); this.files.push(f); return f; }
  addFolder(n) { return this.createFolder(n); }
  child(n) { return this.folders.find(f => f.name === n && !f.trashed) || null; }
}
class MockSheet {
  constructor(name, values) { this.name = name; this.values = values; this.reads = 0; }
  getName() { return this.name; }
  getDataRange() { const self = this; return { getValues: () => { self.reads++; return self.values.map(r => r.slice()); } }; }
}
class MockSpreadsheet {
  constructor(sheets) { this.sheets = sheets; this.lookups = []; }
  getSheetByName(n) { this.lookups.push(n); return this.sheets.find(s => s.name === n) || null; }
  getSheets() { return this.sheets.slice(); }
}

function pad(n) { return (n < 10 ? '0' : '') + n; }
function makeEnv(opts) {
  opts = opts || {};
  const root = new MockFolder('내 드라이브');
  let jual = null;
  if (!opts.noPersonal) {
    const p = root.addFolder('JY_PERSONAL');
    const o = p.addFolder('obsidian-jual');
    jual = o.addFolder('jual');
    if (opts.withDaily) {
      const d = jual.addFolder('데일리');
      if (opts.withJournalFolder) d.addFolder('저널');
    }
  }
  const opened = [];
  const sheets = opts.sheets;
  const books = { [JOURNAL_ID]: new MockSpreadsheet(sheets), [BUDGET_ID]: new MockSpreadsheet([new MockSheet('2026.10', [['', '', '', '종류'], ['10/1', 5000, '', '식비', '비밀가계부메모']])]) };
  const triggers = [];
  const logs = [];
  const lockCalls = { user: 0, script: 0 };
  const propStore = {};
  const digestCalls = [];
  const lock = { held: false, tryLock: (ms) => { if (opts.lockBusy) return false; lock.held = true; return true; }, waitLock: () => { lock.held = true; }, releaseLock: () => { lock.held = false; } };
  const ctx = {
    SHEET_ID: JOURNAL_ID,
    BUDGET_ID: BUDGET_ID,
    SpreadsheetApp: { openById: (id) => { opened.push(id); if (!books[id]) throw new Error('no sheet ' + id); return books[id]; } },
    DriveApp: { getRootFolder: () => root },
    LockService: {
      getUserLock: () => { lockCalls.user++; return lock; },
      getScriptLock: () => { lockCalls.script++; return lock; }
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => { const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); },
      newTrigger: (h) => {
        const spec = { handler: h };
        const b = {
          timeBased: () => b,
          everyHours: (n) => { spec.everyHours = n; return b; },
          create: () => { const t = { getHandlerFunction: () => h, spec }; triggers.push(t); return t; }
        };
        return b;
      }
    },
    Logger: { log: (m) => logs.push(String(m)) },
    Session: { getScriptTimeZone: () => 'Asia/Seoul' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperties: () => Object.assign({}, propStore),
        getProperty: (k) => (k in propStore ? propStore[k] : null),
        setProperty: (k, v) => { propStore[k] = String(v); }
      })
    },
    Utilities: {
      DigestAlgorithm: { MD5: 'MD5' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest: (alg, s, cs) => {
        if (alg !== 'MD5' || cs !== 'UTF_8') throw new Error('expected MD5/UTF_8');
        digestCalls.push(s);
        // Apps Script returns signed bytes (-128..127)
        return Array.from(crypto.createHash('md5').update(s, 'utf8').digest()).map(b => (b > 127 ? b - 256 : b));
      },
      formatDate: (d, tz, fmt) => {
        const y = d.getFullYear(), m = d.getMonth() + 1, dd = d.getDate();
        if (fmt === 'yyyy-M-d') return y + '-' + m + '-' + dd;
        if (fmt === 'yyyy-MM-dd') return y + '-' + pad(m) + '-' + pad(dd);
        throw new Error('unsupported fmt ' + fmt);
      }
    }
  };
  // a foreign trigger that must survive
  triggers.push({ getHandlerFunction: () => 'doSomethingElse', spec: {} });
  vm.createContext(ctx);
  vm.runInContext(GS_CODE, ctx, { filename: 'obsidian_export.gs' });
  const journalFolder = () => {
    if (!jual) return null;
    const d = jual.child('데일리'); return d ? d.child('저널') : null;
  };
  return { ctx, root, jual, journalFolder, opened, books, triggers, logs, lock, lockCalls, propStore };
}

const HEADER = ['날짜', '어제감사 1', '어제감사 2', '어제감사 3', '사업 아이디어', '오늘 할일', '내일 할일', '어제 배운 것/다짐', '불편한 점'];
function baseRows() {
  return [
    ['미라클모닝 저널', '', '', '', '', '', '', '', '', ''],
    ['', '', '', '', '', '', '', '', '', ''],
    [''].concat(HEADER), // header at row 3, date column B
    ['', new Date(2026, 9, 21), '가족', '  건강  ', '날씨', '앱 출시', '운동\r\n독서', '보고서', '꾸준함이 답', '피곤함'],
    ['', '2026. 10. 2', '', '커피', '', '', '산책', '', '', ''],
    ['', new Date(2026, 9, 3), '', '', '', '', '', '', '', ''],   // empty fields -> skipped
    ['', '', '', '', '', '', '', '', '', ''],                     // fully empty -> skipped
    ['', '메모', '날짜아님', '', '', '', '', '', '', '']             // invalid date -> skipped
  ];
}
function journalSheets(rows) {
  return [new MockSheet('시트1', [['날짜'], ['2026-01-01']]), new MockSheet('시트2', rows), new MockSheet('가계부', [['날짜', '금액'], ['2026-10-01', '9999 비밀가계부']])];
}

const EXPECT_1021 = [
  '---',
  'type: journal',
  'date: 2026-10-21',
  'source: 미라클모닝 앱 (자동 동기화 · 여기서 고치면 다음 동기화 때 덮어써짐)',
  'tags:',
  '  - 저널',
  '---',
  '## 🙏 어제 감사',
  '1. 가족',
  '2. 건강',
  '3. 날씨',
  '',
  '## ✅ 오늘 할 일',
  '운동',
  '독서',
  '',
  '## 🌙 내일 할 일',
  '보고서',
  '',
  '## 📖 어제 배운 것 · 다짐',
  '꾸준함이 답',
  '',
  '## 💡 사업 아이디어',
  '앱 출시',
  '',
  '## 😣 불편한 점',
  '피곤함',
  ''
].join('\n');

const EXPECT_1002 = [
  '---',
  'type: journal',
  'date: 2026-10-02',
  'source: 미라클모닝 앱 (자동 동기화 · 여기서 고치면 다음 동기화 때 덮어써짐)',
  'tags:',
  '  - 저널',
  '---',
  '## 🙏 어제 감사',
  '2. 커피',
  '',
  '## ✅ 오늘 할 일',
  '산책',
  ''
].join('\n');

// ---------------- Runner ----------------
const results = [];
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(msg + '\n   expected: ' + JSON.stringify(b) + '\n   actual:   ' + JSON.stringify(a)); }
function test(name, fn) {
  try { fn(); results.push([true, name]); console.log('PASS  ' + name); }
  catch (e) { results.push([false, name]); console.log('FAIL  ' + name + '\n   ' + (e && e.stack || e)); }
}
function plain(o) { return JSON.parse(JSON.stringify(o)); }
function fileMap(folder) { const m = {}; folder.files.forEach(f => { m[f.name] = f; }); return m; }

test('Date object date → 2026-10-21 file with exact markdown', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  const s = plain(env.ctx.exportJournalToObsidian());
  const files = fileMap(env.journalFolder());
  assert(files['2026-10-21 저널.md'], 'file 2026-10-21 저널.md missing; got ' + Object.keys(files));
  eq(files['2026-10-21 저널.md'].content, EXPECT_1021, 'markdown 10-21');
  eq(files['2026-10-21 저널.md'].mime, 'text/markdown', 'mime');
  eq(s, { created: 2, updated: 0, unchanged: 0, skipped: 3 }, 'summary');
});

test('"2026. 10. 2" string date → zero-padded 2026-10-02, empty sections omitted, 감사 keeps slot number', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  env.ctx.exportJournalToObsidian();
  const files = fileMap(env.journalFolder());
  assert(files['2026-10-02 저널.md'], 'file 2026-10-02 저널.md missing; got ' + Object.keys(files));
  eq(files['2026-10-02 저널.md'].content, EXPECT_1002, 'markdown 10-02');
  assert(!/내일 할 일|사업 아이디어|불편한 점|배운 것/.test(files['2026-10-02 저널.md'].content), 'empty sections must be omitted');
  assert(files['2026-10-02 저널.md'].content.endsWith('\n') && !files['2026-10-02 저널.md'].content.endsWith('\n\n'), 'ends with single newline');
});

test('empty row / empty-field row / invalid date skipped (no file)', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  env.ctx.exportJournalToObsidian();
  const names = env.journalFolder().files.map(f => f.name).sort();
  eq(names, ['2026-10-02 저널.md', '2026-10-21 저널.md'], 'only 2 files');
});

test('second run → all unchanged, no writes', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  env.ctx.exportJournalToObsidian();
  const before2 = blobCalls.n;
  const s2 = plain(env.ctx.exportJournalToObsidian());
  eq(s2, { created: 0, updated: 0, unchanged: 2, skipped: 3 }, 'summary run 2');
  eq(blobCalls.n, before2, 'getBlob calls on run 2 (hash should short-circuit)');
  env.journalFolder().files.forEach(f => eq(f.setCount, 0, 'setContent calls for ' + f.name));
  eq(env.journalFolder().files.length, 2, 'file count');
});

test('edited sheet cell → file updated in place (same file, no duplicate)', () => {
  const rows = baseRows();
  const env = makeEnv({ sheets: journalSheets(rows) });
  env.ctx.exportJournalToObsidian();
  const before = fileMap(env.journalFolder())['2026-10-21 저널.md'];
  rows[3][9] = '';            // 불편한 점 비움
  rows[3][7] = '보고서\n회의';  // 내일 할 일 수정
  const s = plain(env.ctx.exportJournalToObsidian());
  eq(s, { created: 0, updated: 1, unchanged: 1, skipped: 3 }, 'summary');
  const after = fileMap(env.journalFolder())['2026-10-21 저널.md'];
  assert(after === before, 'must be same file object');
  eq(after.setCount, 1, 'setContent once');
  assert(after.content.includes('## 🌙 내일 할 일\n보고서\n회의\n'), 'new content present');
  assert(!after.content.includes('불편한 점'), 'emptied section removed');
  eq(env.journalFolder().files.length, 2, 'no duplicate file');
});

test('missing 데일리/저널 folders created; existing ones reused', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  assert(!env.jual.child('데일리'), 'precondition: no 데일리');
  env.ctx.exportJournalToObsidian();
  assert(env.journalFolder(), '저널 folder created');
  const env2 = makeEnv({ sheets: journalSheets(baseRows()), withDaily: true });
  env2.ctx.exportJournalToObsidian();
  eq(env2.jual.folders.filter(f => f.name === '데일리').length, 1, 'single 데일리');
  eq(env2.jual.child('데일리').folders.filter(f => f.name === '저널').length, 1, 'single 저널');
  const env3 = makeEnv({ sheets: journalSheets(baseRows()), withDaily: true, withJournalFolder: true });
  const jf = env3.journalFolder();
  env3.ctx.exportJournalToObsidian();
  assert(env3.journalFolder() === jf && jf.files.length === 2, 'existing 저널 reused');
});

test('missing JY_PERSONAL → clear Korean error, nothing created', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()), noPersonal: true });
  let err = null;
  try { env.ctx.exportJournalToObsidian(); } catch (e) { err = e; }
  assert(err, 'should throw');
  assert(/JY_PERSONAL/.test(err.message) && /찾을 수 없/.test(err.message), 'message: ' + err.message);
  eq(env.root.folders.length, 0, 'root must stay empty');
  assert(!env.lock.held, 'lock released after error');
});

test('missing obsidian-jual (level 2) → error, not created', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()), noPersonal: true });
  env.root.addFolder('JY_PERSONAL');
  let err = null;
  try { env.ctx.exportJournalToObsidian(); } catch (e) { err = e; }
  assert(err && /obsidian-jual/.test(err.message), 'error mentions obsidian-jual');
  eq(env.root.child('JY_PERSONAL').folders.length, 0, 'nothing created under JY_PERSONAL');
});

test('trashed existing file is ignored (new file created, trashed one untouched)', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()), withDaily: true, withJournalFolder: true });
  const jf = env.journalFolder();
  const old = jf.createFile('2026-10-21 저널.md', 'OLD', 'text/markdown'); old.trashed = true;
  const s = plain(env.ctx.exportJournalToObsidian());
  eq(s.created, 2, 'created both');
  eq(old.content, 'OLD', 'trashed file untouched');
});

test('header row not on row 1 (row 3, column B) is detected', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  const s = plain(env.ctx.exportJournalToObsidian());
  eq(s.created, 2, 'created');
  // also header at row 1 column A
  const rows = [HEADER, [new Date(2026, 0, 5), 'a', '', '', '', '', '', '', '']];
  const env2 = makeEnv({ sheets: journalSheets(rows) });
  env2.ctx.exportJournalToObsidian();
  eq(env2.journalFolder().files.map(f => f.name), ['2026-01-05 저널.md'], 'row1 header');
});

test('falls back to first sheet when 시트2 missing', () => {
  const rows = [HEADER, ['2026-3-4', 'x', '', '', '', '', '', '', '']];
  const env = makeEnv({ sheets: [new MockSheet('Sheet1', rows), new MockSheet('가계부', [['날짜'], ['2026-1-1', '비밀가계부']])] });
  env.ctx.exportJournalToObsidian();
  eq(env.journalFolder().files.map(f => f.name), ['2026-03-04 저널.md'], 'first sheet used');
});

test('expense/가계부 never touched or exported', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  env.ctx.setupObsidianTrigger();
  env.ctx.exportJournalToObsidian();
  assert(!env.opened.includes(BUDGET_ID), 'budget spreadsheet opened: ' + env.opened);
  assert(env.opened.every(id => id === JOURNAL_ID), 'only journal opened');
  const jb = env.books[JOURNAL_ID];
  assert(!jb.lookups.some(n => n !== '시트2'), 'looked up other sheets: ' + jb.lookups);
  eq(jb.sheets.find(s => s.name === '가계부').reads, 0, '가계부 tab read');
  env.journalFolder().files.forEach(f => assert(!/비밀가계부|9999/.test(f.content), 'expense data leaked into ' + f.name));
});

test('duplicate date rows → first row wins, no flip-flop', () => {
  const rows = [HEADER, ['2026-10-05', 'first', '', '', '', '', '', '', ''], ['2026. 10. 5', 'second', '', '', '', '', '', '', '']];
  const env = makeEnv({ sheets: journalSheets(rows) });
  const s = plain(env.ctx.exportJournalToObsidian());
  eq(s, { created: 1, updated: 0, unchanged: 0, skipped: 1 }, 'summary');
  assert(env.journalFolder().files[0].content.includes('1. first'), 'first row content');
  const s2 = plain(env.ctx.exportJournalToObsidian());
  eq(s2.unchanged, 1, 'stable');
});

test('user lock busy → returns quietly, no Drive writes', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()), lockBusy: true });
  const r = env.ctx.exportJournalToObsidian();
  assert(r === null || r === undefined, 'returns nothing');
  eq(env.lockCalls.user, 1, 'getUserLock called once');
  assert(!env.jual.child('데일리'), 'no folders created');
  eq(env.opened.length, 0, 'sheet not opened');
});

test('export uses getUserLock and never getScriptLock (no contention with doPost)', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  env.ctx.exportJournalToObsidian();
  env.ctx.setupObsidianTrigger();
  env.ctx.removeObsidianTrigger();
  assert(env.lockCalls.user >= 2, 'getUserLock used: ' + env.lockCalls.user);
  eq(env.lockCalls.script, 0, 'getScriptLock calls');
  assert(!env.lock.held, 'lock released');
  assert(!/getScriptLock/.test(GS_CODE), 'getScriptLock appears in .gs');
});

test('setupObsidianTrigger idempotent: exactly one hourly trigger, foreign trigger kept, export runs', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  const s1 = plain(env.ctx.setupObsidianTrigger());
  env.ctx.setupObsidianTrigger();
  env.ctx.setupObsidianTrigger();
  const mine = env.triggers.filter(t => t.getHandlerFunction() === 'exportJournalToObsidian');
  eq(mine.length, 1, 'one export trigger');
  eq(mine[0].spec.everyHours, 1, 'hourly');
  eq(env.triggers.filter(t => t.getHandlerFunction() === 'doSomethingElse').length, 1, 'foreign trigger kept');
  eq(s1.created, 2, 'setup ran export');
  eq(env.journalFolder().files.length, 2, 'files');
});

test('removeObsidianTrigger removes only export triggers', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  env.ctx.setupObsidianTrigger();
  const n = env.ctx.removeObsidianTrigger();
  eq(n, 1, 'removed count');
  eq(env.triggers.map(t => t.getHandlerFunction()), ['doSomethingElse'], 'remaining');
});

test('hash stored per date as hex MD5 of exact markdown', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  env.ctx.exportJournalToObsidian();
  const expect = crypto.createHash('md5').update(EXPECT_1021, 'utf8').digest('hex');
  eq(env.propStore['obs_md5_2026-10-21'], expect, 'hash 10-21');
  assert(/^[0-9a-f]{32}$/.test(env.propStore['obs_md5_2026-10-02']), 'hash 10-02 hex');
  eq(Object.keys(env.propStore).sort(), ['obs_md5_2026-10-02', 'obs_md5_2026-10-21'], 'only journal date keys');
});

test('second run: zero getBlob calls, zero setContent/createFile', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  env.ctx.exportJournalToObsidian();
  const jf = env.journalFolder();
  const b0 = blobCalls.n;
  let created = 0; const origCreate = jf.createFile.bind(jf); jf.createFile = (...a) => { created++; return origCreate(...a); };
  const s = plain(env.ctx.exportJournalToObsidian());
  eq(blobCalls.n - b0, 0, 'getBlob calls');
  eq(created, 0, 'createFile calls');
  jf.files.forEach(f => eq(f.setCount, 0, 'setContent ' + f.name));
  eq(s.unchanged, 2, 'unchanged');
});

test('manually trashed file is recreated even though hash is stored', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  env.ctx.exportJournalToObsidian();
  assert(env.propStore['obs_md5_2026-10-21'], 'hash stored');
  const jf = env.journalFolder();
  const old = jf.files.find(f => f.name === '2026-10-21 저널.md');
  old.trashed = true;
  const s = plain(env.ctx.exportJournalToObsidian());
  eq(s, { created: 1, updated: 0, unchanged: 1, skipped: 3 }, 'summary');
  const live = jf.files.filter(f => f.name === '2026-10-21 저널.md' && !f.trashed);
  eq(live.length, 1, 'one live file');
  eq(live[0].content, EXPECT_1021, 'recreated content');
});

test('manually deleted (removed from folder) file is recreated even though hash is stored', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()) });
  env.ctx.exportJournalToObsidian();
  const jf = env.journalFolder();
  jf.files = jf.files.filter(f => f.name !== '2026-10-02 저널.md');
  const s = plain(env.ctx.exportJournalToObsidian());
  eq(s.created, 1, 'created');
  eq(jf.files.find(f => f.name === '2026-10-02 저널.md').content, EXPECT_1002, 'content');
});

test('edited row still updates with hash cache, new hash stored, next run unchanged', () => {
  const rows = baseRows();
  const env = makeEnv({ sheets: journalSheets(rows) });
  env.ctx.exportJournalToObsidian();
  const h0 = env.propStore['obs_md5_2026-10-21'];
  rows[3][2] = '가족 사랑';
  const s = plain(env.ctx.exportJournalToObsidian());
  eq(s, { created: 0, updated: 1, unchanged: 1, skipped: 3 }, 'summary');
  const f = env.journalFolder().files.find(x => x.name === '2026-10-21 저널.md');
  assert(f.content.includes('1. 가족 사랑'), 'updated content');
  assert(env.propStore['obs_md5_2026-10-21'] !== h0, 'hash changed');
  eq(env.propStore['obs_md5_2026-10-21'], crypto.createHash('md5').update(f.content, 'utf8').digest('hex'), 'hash matches file');
  const b0 = blobCalls.n;
  const s3 = plain(env.ctx.exportJournalToObsidian());
  eq(s3.unchanged, 2, 'stable'); eq(blobCalls.n - b0, 0, 'no reads');
});

test('stale/missing hash with identical existing file → read once, unchanged, hash backfilled', () => {
  const env = makeEnv({ sheets: journalSheets(baseRows()), withDaily: true, withJournalFolder: true });
  const jf = env.journalFolder();
  jf.createFile('2026-10-21 저널.md', EXPECT_1021, 'text/markdown');
  env.propStore['obs_md5_2026-10-02'] = 'deadbeef';
  const b0 = blobCalls.n;
  const s = plain(env.ctx.exportJournalToObsidian());
  eq(s, { created: 1, updated: 0, unchanged: 1, skipped: 3 }, 'summary');
  eq(blobCalls.n - b0, 1, 'one read for 10-21');
  eq(jf.files.find(f => f.name === '2026-10-21 저널.md').setCount, 0, 'no rewrite');
  assert(/^[0-9a-f]{32}$/.test(env.propStore['obs_md5_2026-10-21']), 'hash backfilled');
  assert(env.propStore['obs_md5_2026-10-02'] !== 'deadbeef', 'stale hash replaced');
});

test('.gs does not redeclare SHEET_ID and never deletes', () => {
  assert(!/var\s+SHEET_ID\b|let\s+SHEET_ID\b|const\s+SHEET_ID\b/.test(GS_CODE), 'SHEET_ID redeclared');
  assert(!/setTrashed|removeFile|\.remove\(|deleteFile/.test(GS_CODE), 'deletion API used');
  assert(!/BUDGET_ID/.test(GS_CODE), 'BUDGET_ID referenced');
});

const failed = results.filter(r => !r[0]).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' passed' + (failed ? ', ' + failed + ' FAILED' : ''));
process.exit(failed ? 1 : 0);
