/**
 * 미라클모닝 저널 → 옵시디언(Google Drive) 자동 내보내기
 *
 * 설치 방법
 *  1) script.google.com 에서 "미라클모닝 앱 시트연동" 프로젝트를 연다.
 *  2) 파일 옆 [+] → 스크립트 → 이름을 obsidian_export 로 만들고 이 코드를 통째로 붙여넣고 저장한다.
 *     (같은 프로젝트의 Code.gs 에 있는 SHEET_ID 를 그대로 사용하므로 여기서 다시 선언하지 않는다.)
 *  3) 위쪽 함수 선택에서 setupObsidianTrigger 를 고르고 [실행] → Google Drive 권한을 허용한다.
 *     이후 1시간마다 자동으로 저널이 내보내진다. 멈추려면 removeObsidianTrigger 를 실행한다.
 *
 * 내보내는 곳: 내 드라이브/JY_PERSONAL/obsidian-jual/jual/데일리/저널/YYYY-MM-DD 저널.md
 *  - JY_PERSONAL, obsidian-jual, jual 폴더는 이미 있어야 한다(없으면 오류, 절대 새로 만들지 않음).
 *  - 데일리, 저널 폴더는 없으면 만든다.
 *  - 파일은 절대 지우지 않는다. 내용이 달라졌을 때만 덮어쓴다.
 *  - 저널(시트2)만 내보낸다. 가계부 데이터는 읽지도 내보내지도 않는다.
 */

var OBS_FOLDER_PATH_ = ['JY_PERSONAL', 'obsidian-jual', 'jual', '데일리', '저널'];
var OBS_MUST_EXIST_ = 3; // 앞의 3단계는 반드시 이미 있어야 함
var OBS_HANDLER_ = 'exportJournalToObsidian';
var OBS_HASH_PREFIX_ = 'obs_md5_'; // 스크립트 속성 키: obs_md5_YYYY-MM-DD

/** 문자열 → MD5 16진수 */
function obsMd5_(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, s, Utilities.Charset.UTF_8);
  var hex = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = (bytes[i] + 256) % 256;
    hex += (b < 16 ? '0' : '') + b.toString(16);
  }
  return hex;
}

/** 날짜 셀 → 'YYYY-MM-DD' (해석 불가면 null) */
function obsDate_(v) {
  if (v === null || v === undefined || v === '') return null;
  var y, m, d;
  if (Object.prototype.toString.call(v) === '[object Date]') {
    if (isNaN(v.getTime())) return null;
    var s = Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-M-d').split('-');
    y = +s[0]; m = +s[1]; d = +s[2];
  } else {
    var mt = String(v).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
    if (!mt) return null;
    y = +mt[1]; m = +mt[2]; d = +mt[3];
  }
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  return y + '-' + (m < 10 ? '0' : '') + m + '-' + (d < 10 ? '0' : '') + d;
}

/** 셀 값 → 정리된 텍스트 (줄 유지, 앞뒤 공백 제거) */
function obsText_(v) {
  if (v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    v = Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  var lines = String(v).replace(/\r\n?/g, '\n').split('\n');
  for (var i = 0; i < lines.length; i++) lines[i] = lines[i].replace(/\s+$/, '');
  return lines.join('\n').replace(/^\s+|\s+$/g, '');
}

/** 저널 한 줄(9칸: 날짜 + 8개 항목) → 마크다운. 내용이 없으면 null */
function obsMarkdown_(date, f) {
  // f: [감사1, 감사2, 감사3, 사업아이디어, 오늘할일, 내일할일, 배운것/다짐, 불편한점]
  var sections = [];
  var thanks = [];
  for (var i = 0; i < 3; i++) {
    if (f[i]) thanks.push((i + 1) + '. ' + f[i].split('\n').join('\n   '));
  }
  if (thanks.length) sections.push('## 🙏 어제 감사\n' + thanks.join('\n'));
  var rest = [
    ['✅ 오늘 할 일', f[4]],
    ['🌙 내일 할 일', f[5]],
    ['📖 어제 배운 것 · 다짐', f[6]],
    ['💡 사업 아이디어', f[3]],
    ['😣 불편한 점', f[7]]
  ];
  for (var k = 0; k < rest.length; k++) {
    if (rest[k][1]) sections.push('## ' + rest[k][0] + '\n' + rest[k][1]);
  }
  if (!sections.length) return null;
  return [
    '---',
    'type: journal',
    'date: ' + date,
    'source: 미라클모닝 앱 (자동 동기화 · 여기서 고치면 다음 동기화 때 덮어써짐)',
    'tags:',
    '  - 저널',
    '---',
    ''
  ].join('\n') + sections.join('\n\n') + '\n';
}

/** 이름으로 (휴지통 아닌) 하위 폴더 찾기 */
function obsChildFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed()) return f;
  }
  return null;
}

/** 내보낼 폴더 찾기 (앞 3단계는 없으면 오류, 데일리/저널은 없으면 생성) */
function obsTargetFolder_() {
  var cur = DriveApp.getRootFolder();
  for (var i = 0; i < OBS_FOLDER_PATH_.length; i++) {
    var name = OBS_FOLDER_PATH_[i];
    var next = obsChildFolder_(cur, name);
    if (!next) {
      if (i < OBS_MUST_EXIST_) {
        throw new Error('옵시디언 폴더를 찾을 수 없어요: 내 드라이브/' +
          OBS_FOLDER_PATH_.slice(0, i + 1).join('/') +
          ' 폴더가 없습니다. 폴더 이름과 위치를 확인해 주세요. (이 폴더는 자동으로 만들지 않습니다)');
      }
      next = cur.createFolder(name);
    }
    cur = next;
  }
  return cur;
}

/** 시트에서 저널 행 읽기 → [{date, fields}] (가계부는 건드리지 않음) */
function obsReadJournal_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName('시트2') || ss.getSheets()[0];
  var all = sh.getDataRange().getValues();
  var hr = -1, dc = 0;
  for (var h = 0; h < Math.min(all.length, 30); h++) {
    var hc = all[h].indexOf('날짜');
    if (hc >= 0) { hr = h; dc = hc; break; }
  }
  if (hr < 0) throw new Error('저널 시트에서 "날짜" 머리글을 찾을 수 없어요.');
  var rows = [], skipped = 0, seen = {};
  for (var r = hr + 1; r < all.length; r++) {
    var row = all[r];
    var date = obsDate_(row[dc]);
    var fields = [];
    var any = false;
    for (var c = 1; c <= 8; c++) {
      var t = obsText_(row[dc + c]);
      fields.push(t);
      if (t) any = true;
    }
    // 날짜가 없거나, 내용이 없거나, 같은 날짜가 앞에 이미 있으면(앱은 첫 행을 기준으로 씀) 건너뜀
    if (!date || !any || seen[date]) { skipped++; continue; }
    seen[date] = true;
    rows.push({ date: date, fields: fields });
  }
  return { rows: rows, skipped: skipped };
}

/** 메인: 저널을 옵시디언 폴더로 내보내기 (트리거가 1시간마다 실행) */
function exportJournalToObsidian() {
  // 사용자 잠금: 앱 저장(doPost)의 스크립트 잠금과 경쟁하지 않고, 내보내기끼리만 겹치지 않게 함
  var lock = LockService.getUserLock();
  if (!lock.tryLock(30000)) {
    Logger.log('다른 작업이 실행 중이라 이번 옵시디언 내보내기는 건너뜁니다.');
    return null;
  }
  try {
    var data = obsReadJournal_();
    var folder = obsTargetFolder_();
    // 폴더 안 파일을 한 번만 훑어 이름 → 파일 맵 생성
    var existing = {};
    var it = folder.getFiles();
    while (it.hasNext()) {
      var f = it.next();
      if (f.isTrashed()) continue;
      var n = f.getName();
      if (!existing[n]) existing[n] = f;
    }
    // 날짜별 내용 해시: 같으면 파일 내용을 다시 읽지 않음 (매시간 실행 비용 절약)
    var props = PropertiesService.getScriptProperties();
    var hashes = props.getProperties() || {};
    var summary = { created: 0, updated: 0, unchanged: 0, skipped: data.skipped };
    for (var i = 0; i < data.rows.length; i++) {
      var row = data.rows[i];
      var content = obsMarkdown_(row.date, row.fields);
      if (!content) { summary.skipped++; continue; }
      var name = row.date + ' 저널.md';
      var file = existing[name];
      var key = OBS_HASH_PREFIX_ + row.date;
      var hash = obsMd5_(content);
      if (file && hashes[key] === hash) {
        summary.unchanged++;
        continue;
      }
      if (file) {
        var old = file.getBlob().getDataAsString('UTF-8');
        if (old === content) {
          summary.unchanged++;
        } else {
          file.setContent(content);
          summary.updated++;
        }
      } else {
        existing[name] = folder.createFile(name, content, 'text/markdown');
        summary.created++;
      }
      if (hashes[key] !== hash) {
        props.setProperty(key, hash);
        hashes[key] = hash;
      }
    }
    Logger.log('옵시디언 내보내기 완료: 새로 만듦 ' + summary.created + ', 갱신 ' + summary.updated +
      ', 그대로 ' + summary.unchanged + ', 건너뜀 ' + summary.skipped);
    return summary;
  } finally {
    lock.releaseLock();
  }
}

/** 1시간마다 자동 실행 설정 (한 번만 실행하면 됨, 여러 번 실행해도 트리거는 1개) */
function setupObsidianTrigger() {
  removeObsidianTrigger();
  ScriptApp.newTrigger(OBS_HANDLER_).timeBased().everyHours(1).create();
  Logger.log('옵시디언 자동 내보내기 트리거를 1시간 간격으로 설정했어요.');
  return exportJournalToObsidian();
}

/** 자동 실행 끄기 */
function removeObsidianTrigger() {
  var ts = ScriptApp.getProjectTriggers();
  var removed = 0;
  for (var i = 0; i < ts.length; i++) {
    if (ts[i].getHandlerFunction() === OBS_HANDLER_) {
      ScriptApp.deleteTrigger(ts[i]);
      removed++;
    }
  }
  Logger.log('옵시디언 내보내기 트리거 ' + removed + '개를 삭제했어요.');
  return removed;
}
