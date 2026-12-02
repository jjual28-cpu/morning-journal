# 저널 → 옵시디언 자동 내보내기

미라클모닝 앱이 구글 시트(시트2)에 저장한 **저널**을 1시간마다 옵시디언 보관함 폴더에 날짜별 마크다운 파일로 만들어 줍니다.

- 저장 위치: `내 드라이브/JY_PERSONAL/obsidian-jual/jual/데일리/저널/YYYY-MM-DD 저널.md`
- `JY_PERSONAL/obsidian-jual/jual` 폴더는 이미 있어야 합니다. (`데일리`, `저널` 폴더는 없으면 자동으로 만듭니다.)
- 내용이 바뀐 날짜 파일만 덮어쓰고, 파일을 지우지는 않습니다.
- 옵시디언에서 직접 고친 내용은 시트 내용이 바뀌면 다음 동기화 때 덮어써집니다. 수정은 앱(시트)에서 하세요.
- **저널만** 내보냅니다. 가계부 데이터는 읽지도 내보내지도 않습니다.

## 설치 (한 번만)

1. [script.google.com](https://script.google.com) → **미라클모닝 앱 시트연동** 프로젝트를 엽니다.
2. 파일 옆 **+ (파일 추가) → 스크립트** → 이름을 `obsidian_export` 로 하고, `obsidian_export.gs` 내용을 통째로 붙여넣은 뒤 **저장**합니다.
3. 위쪽 함수 선택에서 **setupObsidianTrigger** 를 고르고 **실행** → 구글 드라이브 **권한 허용**.
   - "Google에서 확인하지 않은 앱" 화면이 나오면 **고급 → (프로젝트 이름)(으)로 이동(안전하지 않음) → 허용** 을 누르세요. 내가 직접 만든 내 스크립트라서 나오는 안내이니 괜찮습니다.
   - 처음 한 번 바로 내보내고, 이후 1시간마다 자동 실행됩니다. (실행 로그에 만듦/갱신/그대로/건너뜀 개수가 나옵니다.)
   - 저널이 많으면 첫 실행은 1분 정도 걸릴 수 있어요.

> 앱 시트연동 안내와 달리, 이 파일은 **웹 앱 재배포(새 버전 배포)가 필요 없습니다.** 저장 후 setupObsidianTrigger 실행만 하면 됩니다.

> 시간대 확인 (둘 다 서울이어야 날짜가 하루씩 밀리지 않습니다)
> - 스크립트: 왼쪽 ⚙️ **프로젝트 설정 → 시간대** = **(GMT+09:00) 서울 / Asia/Seoul**
> - 저널 시트: 스프레드시트에서 **파일 → 설정 → 시간대** = **(GMT+09:00) 서울**

## 멈추기

함수 선택에서 **removeObsidianTrigger** 를 고르고 **실행**하면 자동 내보내기가 꺼집니다. 이미 만들어진 파일은 그대로 남습니다.

## 테스트 (개발용)

```
node apps-script/test/obsidian_export.test.js
```

---

# 아침 알림 실패 메일 고치기 (morningPush)

"Summary of failures for Google Apps Script: 미라클모닝 앱 시트연동" 메일은 `morningPush`(15분마다 아침 알림 서버를 부르는 트리거)가
구글 서버 일시 오류(`We're sorry, a server error occurred…`, `…reading from storage. Error code INTERNAL`)로 가끔 멈춰서 옵니다.
코드 버그가 아니라 구글 쪽 일시 오류라, 한 번 더 시도하고 그래도 안 되면 조용히 넘어가게 감쌉니다. 기존 `morningPush` 코드는 고치지 않습니다.

1. [script.google.com](https://script.google.com) → **미라클모닝 앱 시트연동** 프로젝트를 엽니다.
2. 파일 옆 **+ → 스크립트** → 이름 `morning_push_safe` → `morning_push_safe.gs` 내용을 통째로 붙여넣고 **저장**.
3. 위쪽 함수 선택에서 **setupMorningPushSafeTrigger** 를 고르고 **실행** (권한 창이 나오면 허용).
   - 실행 로그에 "트리거 1개를 지우고 morningPushSafe 15분 트리거 1개를 만들었어요"가 나오면 끝입니다.
4. 확인: 왼쪽 ⏰ **트리거** 메뉴에 `morningPushSafe` (15분마다) 1개만 있고 `morningPush` 트리거는 없어야 합니다.

- 웹 앱 재배포는 필요 없습니다.
- 토큰이 틀렸거나 함수가 없는 것 같은 **진짜 오류**는 계속 실패 메일로 옵니다(놓치지 않게).
- 되돌리기: 트리거 메뉴에서 `morningPushSafe`를 지우고 `morningPush`를 15분 간격으로 다시 추가.
- 테스트(개발용): `node apps-script/test/morning_push_safe.test.js`
