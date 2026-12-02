/**
 * morningPush 안전 실행 (구글 일시 오류로 실패 메일이 오는 것 막기)
 *
 * 원인(실패 메일 원문, 2026-10-21 ~ 11-29):
 *   morningPush  "We're sorry, a server error occurred. Please wait a bit and try again."
 *   morningPush  "We're sorry, a server error occurred while reading from storage. Error code INTERNAL."
 *   → 코드 버그가 아니라 구글 서버 쪽 일시 오류. 15분마다(하루 96번) 도는 트리거라 가끔 한 번씩 걸림.
 *
 * 하는 일:
 *   - 기존 morningPush 는 그대로 두고, 이 함수(morningPushSafe)가 대신 트리거로 돈다.
 *   - 일시 오류면 15초 쉬고 한 번 더 시도. 그래도 안 되면 로그만 남기고 정상 종료(→ 실패 메일 안 옴).
 *   - 일시 오류가 아닌 진짜 오류(토큰 틀림, 함수 없음 등)는 그대로 실패로 남겨 메일로 알 수 있게 한다.
 *
 * 설치: apps-script/README_obsidian.md 아래쪽 "아침 알림 실패 메일 고치기" 참고.
 */

var MPS_HANDLER_ = 'morningPushSafe';
var MPS_OLD_HANDLER_ = 'morningPush';
var MPS_RETRY_WAIT_MS_ = 15000;

/** 구글 쪽 일시 오류인지 (다시 하면 되는 오류) */
function mpsIsTransient_(err) {
  var s = String(err && err.message ? err.message : err);
  return /server error occurred|reading from storage|Error code INTERNAL|Service invoked too many times|Address unavailable|timed out|Timeout|Exception: Service error|try again/i.test(s);
}

/** 트리거가 부르는 함수 */
function morningPushSafe() {
  for (var attempt = 1; attempt <= 2; attempt++) {
    try {
      morningPush();
      return true;
    } catch (err) {
      if (!mpsIsTransient_(err)) throw err; // 진짜 오류는 메일로 알 수 있게 그대로
      Logger.log('morningPush 일시 오류 (' + attempt + '번째): ' + err);
      if (attempt < 2) Utilities.sleep(MPS_RETRY_WAIT_MS_);
    }
  }
  Logger.log('morningPush 일시 오류가 계속돼 이번 15분은 건너뜁니다. 다음 실행에서 다시 보냅니다.');
  return false;
}

/**
 * 한 번만 실행: morningPush 트리거를 morningPushSafe 로 바꾼다 (같은 15분 간격).
 * 여러 번 실행해도 트리거는 1개만 남는다.
 */
function setupMorningPushSafeTrigger() {
  var ts = ScriptApp.getProjectTriggers();
  var removed = 0;
  for (var i = 0; i < ts.length; i++) {
    var h = ts[i].getHandlerFunction();
    if (h === MPS_OLD_HANDLER_ || h === MPS_HANDLER_) {
      ScriptApp.deleteTrigger(ts[i]);
      removed++;
    }
  }
  ScriptApp.newTrigger(MPS_HANDLER_).timeBased().everyMinutes(15).create();
  Logger.log('아침 알림 트리거 ' + removed + '개를 지우고 morningPushSafe 15분 트리거 1개를 만들었어요.');
  return removed;
}
