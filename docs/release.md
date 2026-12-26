# 새 버전 내보내기

앱은 켜고 10초 뒤와, 그 뒤로 창을 다시 볼 때(12시간에 한 번까지) 이 저장소(`akaz01/grizz`) Releases의 최신 배포를 확인한다.
새 버전은 뒤에서 받아 두기만 하고, 사용자가 왼쪽 아래 "새 버전으로 다시 켜기"를 눌러야 바뀐다.

Windows 설치 파일은 **GitHub가 만든 것을 그대로** 올린다. 내 컴퓨터에서 만든 파일은 올리지 않는다: 공개된 코드로 만들었다는 증명이 붙지 않는다.

1. `package.json`의 `version`을 올리고(`npm install --package-lock-only`로 잠금 파일도) 커밋해 `main`에 올린다. 검사가 통과하는지 본다.
2. 같은 번호의 태그를 올린다. 번호가 다르면 만들기가 멈춘다.

   ```powershell
   git tag v<버전>; git push origin v<버전>
   ```

3. GitHub의 [Build](https://github.com/akaz01/grizz/actions/workflows/build.yml)가 검사(`check`), 만들기(`installer`), 증명 붙이기(`attest`)를 차례로 끝낼 때까지 기다린다.
4. 만든 파일을 새 폴더에 받는다. (`<번호>`는 그 실행의 주소 끝에 있는 숫자)

   ```powershell
   gh run download <번호> --repo akaz01/grizz --name grizz-installer-unsigned --dir release-github
   ```

5. 세 파일 모두 증명을 확인한다. 하나라도 실패하면 올리지 않는다.

   ```powershell
   Get-ChildItem release-github | ForEach-Object { gh attestation verify $_.FullName --repo akaz01/grizz --signer-workflow akaz01/grizz/.github/workflows/build.yml --source-ref refs/tags/v<버전> }
   ```

6. 받은 설치 파일로 실제로 설치와 업데이트를 한 번 해 본 뒤, 세 파일을 함께 올린다. (`latest.yml`이 빠지면 앱이 새 버전을 찾지 못한다)

   ```powershell
   gh release create v<버전> (Get-ChildItem release-github).FullName --repo akaz01/grizz --verify-tag --title "Grizz <버전>" --notes "바뀐 점"
   ```

## 받은 파일 확인하기 · Verify a download
누구나 [GitHub CLI](https://cli.github.com)로, 받은 설치 파일이 이 저장소의 코드로 GitHub에서 만든 것인지 확인할 수 있다. 증명은 0.1.0 다음 버전부터 붙는다.
Anyone can check that an installer was built by GitHub from this repository. Releases after 0.1.0 have this proof.

```powershell
gh attestation verify Grizz-Setup-<version>.exe --repo akaz01/grizz
```

이 증명은 어디서 어떤 코드로 만들었는지를 알려 줄 뿐, 코드 서명은 아니다. Windows의 “PC 보호” 창은 그대로 뜰 수 있다.
This shows where the file came from. It is not a code signature, so Windows may still show its warning.

## 직접 만들어 쓰기 · Build it yourself
내려받은 파일 대신 코드에서 직접 만들어 써도 된다. Node.js 24가 필요하다.

```powershell
npm ci
npm run fetch:whisper   # 받아쓰기 엔진 (처음 한 번)
npm run dist            # release/Grizz-Setup-<버전>.exe
```

## 알아 둘 것
- 코드 서명이 없다. 앱은 파일의 지문(sha512)만 확인하고 위의 증명은 보지 않으므로, 저장소에 올릴 수 있는 사람은 모든 사용자의 컴퓨터에 설치할 수 있는 셈이다. 계정의 2단계 인증을 꼭 켜 둔다.
- 업데이트 기능 자체가 고장 난 버전을 내보내면 그 버전을 쓰는 사람에게는 고친 버전도 닿지 않는다. 내보내기 전에 실제 업데이트를 한 번 해 본다.

## 맥용 (Apple 칩)
코드는 `feat/macos` 가지에 있다. 같은 번호의 Windows 배포에 파일을 더해 내보낸다. Xcode 명령줄 도구와 cmake가 필요하다.

```sh
npm ci
npm run fetch:whisper   # 받아쓰기 엔진을 소스에서 만든다 (처음 한 번)
npm run dist:mac        # release/Grizz-<버전>-arm64.dmg
```

- 키체인에 Apple의 "Developer ID Application" 인증서가 없으면 임시 서명만 한다. 만든 맥에서 시험하는 용도이고, 다른 사람이 내려받으면 맥이 막는다.
- 배포하려면 Apple Developer Program에 가입해 그 인증서를 만들고, 공증(notarize)도 받아야 한다. 공증 비밀번호는 키체인에 넣어 두고 이름만 준다.

  ```sh
  xcrun notarytool store-credentials grizz
  GRIZZ_MAC_RELEASE=1 APPLE_KEYCHAIN_PROFILE=grizz npm run dist:mac
  ```

- `GRIZZ_MAC_RELEASE=1`을 주면 인증서나 공증 값이 빠졌을 때 만들지 않고 멈춘다.
- 맥은 서명한 앱만 스스로 업데이트할 수 있다. 서명해 만들면 dmg와 함께 업데이트용 zip과 `latest-mac.yml`이 나오고, 앱도 새 버전을 확인한다. 배포할 때 세 가지를 함께 올린다. 2026-12-26에 정식 서명한 0.1.0(시험용 번호)이 내 컴퓨터 안의 서버에서 0.1.1을 받아 스스로 바뀌는 것을 확인했다. GitHub에서 받는 것은 첫 배포 뒤에 확인한다.
- 앱은 최신 배포 하나만 본다. 한 배포에 `latest.yml`(Windows)과 `latest-mac.yml`(맥)이 모두 있어야 한다. 하나라도 빠지면 그쪽 사용자는 새 버전을 찾지 못한다. 그래서 새 번호는 초안(`gh release create --draft`)에 두 쪽 파일을 모두 올린 뒤 공개하고, 맥 파일만 든 배포를 최신으로 만들지 않는다. 이미 나온 번호에 맥용을 더할 때는 dmg, zip, blockmap을 먼저 올리고 `latest-mac.yml`을 마지막에 올린다. 맥 파일은 서명 때문에 내 컴퓨터에서 만들므로 위의 GitHub 증명이 없고, 대신 Apple의 서명과 공증이 붙는다.
- 처음 내보내기 전에 서명한 앱으로 해 볼 것: 실제 업데이트, dmg에서 바로 켜기, Grizz를 켠 채 로그아웃하기.
- 맥 앱스토어에는 올릴 수 없다: 샌드박스 안에서는 따로 설치한 AI 도구와 git을 실행하지 못한다.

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
