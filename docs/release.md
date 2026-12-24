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

## Microsoft Store판
설치판과 같은 코드로 포장만 다르게 만든다. 저장 폴더는 `%USERPROFILE%\.grizz`이고, 서명과 업데이트는 Store가 한다.

1. Partner Center의 [제품 관리 → 제품 ID]에 나오는 세 값을 환경 변수로 준다. (넣지 않으면 시험용 값이 들어가 Store가 받지 않는다)

   ```powershell
   $env:GRIZZ_STORE_IDENTITY = "Package/Identity/Name"
   $env:GRIZZ_STORE_PUBLISHER = "Package/Identity/Publisher"
   $env:GRIZZ_STORE_PUBLISHER_NAME = "Package/Properties/PublisherDisplayName"
   npm run dist:store
   ```

2. `release/Grizz-Store-<버전>.appx`를 Partner Center의 [패키지]에 올린다. 꾸러미 번호는 첫 자리가 하나 크다(0.1.0 → 1.1.0.0). Store가 0으로 시작하는 번호를 받지 않기 때문이다.
3. 소개 글과 심사 메모는 [store/listing.md](store/listing.md)를 그대로 쓴다.
4. 같은 번호의 꾸러미는 두 번 올릴 수 없다. 고쳐서 다시 낼 때는 `version`을 올린다.
