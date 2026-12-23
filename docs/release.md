# 새 버전 내보내기

앱은 켜고 10초 뒤와, 그 뒤로 창을 다시 볼 때(12시간에 한 번까지) 이 저장소(`akaz01/grizz`) Releases의 최신 배포를 확인한다.
새 버전은 뒤에서 받아 두기만 하고, 사용자가 왼쪽 아래 "새 버전으로 다시 켜기"를 눌러야 바뀐다.

1. `package.json`의 `version`을 올리고(`npm install --package-lock-only`로 잠금 파일도) 커밋한다.
2. `npm run dist` → `release/`에 `Grizz-Setup-<버전>.exe`, `.exe.blockmap`, `latest.yml`이 생긴다.
3. 세 파일을 함께 올린다. (`latest.yml`이 빠지면 앱이 새 버전을 찾지 못한다)

   ```powershell
   gh release create v<버전> release/Grizz-Setup-<버전>.exe release/Grizz-Setup-<버전>.exe.blockmap release/latest.yml --repo akaz01/grizz --title "Grizz <버전>" --notes "바뀐 점"
   ```

## 알아 둘 것
- 코드 서명이 없다. 앱은 파일의 지문(sha512)만 확인하므로, 저장소에 올릴 수 있는 사람은 모든 사용자의 컴퓨터에 설치할 수 있는 셈이다. 계정의 2단계 인증을 꼭 켜 둔다.
- 업데이트 기능 자체가 고장 난 버전을 내보내면 그 버전을 쓰는 사람에게는 고친 버전도 닿지 않는다. 내보내기 전에 실제 업데이트를 한 번 해 본다.
