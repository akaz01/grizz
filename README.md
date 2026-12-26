![Grizz — 여러 AI를 한 화면에서, 한 줄로 지휘하세요](docs/images/hero-ko.png)

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-8468ff" alt="MIT 허가서"></a>
  <img src="https://img.shields.io/badge/Windows_11-x64-2b2c33" alt="Windows 11 64비트">
  <img src="https://img.shields.io/badge/macOS_13.3%2B-Apple_silicon-2b2c33" alt="macOS 13.3 이상, Apple 칩">
  <img src="https://img.shields.io/badge/상태-초기_버전-b49bf0" alt="초기 버전">
</p>

<p align="center">
  <b>한국어</b> · <a href="README.en.md">English</a> &nbsp;|&nbsp;
  <a href="#시작하기">시작하기</a> · <a href="#단축키">단축키</a> · <a href="#개인정보">개인정보</a> · <a href="CONTRIBUTING.md">함께 만들기</a>
</p>

AI 터미널을 여러 개 켜 두면 어느 창이 끝났는지, 어느 창이 허락을 기다리는지 찾아다니게 됩니다.<br>
**Grizz는 그 터미널들을 한 창에 모으고, 일을 나누고 합치는 것까지 도와주는 Windows·Mac 앱입니다.**

![할 일을 한 번 말하면 AI 셋이 나눠서 만들고, 만들지 않은 AI가 검사하고, 완성된 홈페이지가 Grizz 안에서 열리는 모습](docs/images/demo-ko.gif)

## 왜 만들었나요

**바로 제가 쓰려고 만들었습니다.** 저는 전문 개발자가 아니라 AI에게 말로 시켜 만드는 바이브 코더입니다.

비슷한 프로그램은 이미 있었습니다. 하지만 화면이 너무 복잡했고, 개발을 잘 모르는 바이브 코더에게는 너무 무겁게 느껴졌습니다. 그래서 **전문 개발자가 아닌 바이브 코더를 위해** Grizz를 만들었습니다. 화면에는 꼭 필요한 것만 두고, 어려운 말 대신 쉬운 말로 알려 줍니다.

## 한 번 말하면, 나눠서 끝냅니다

![나 → Orchestrator → Codex·Gemini·Claude → 다른 AI가 검토 → 합치기](docs/images/flow-ko.png)

할 일을 Orchestrator에게 말하면 일마다 맞는 AI에게 맡깁니다. 일꾼은 저마다 git 별도 폴더에서 일할 수 있어 서로 부딪히지 않습니다. 큰 변경은 **만들지 않은 AI의 검토를 통과해야** 합쳐집니다. 누가 지휘하고 누가 일할지는 설정에서 고릅니다.

## 이런 점이 좋아요

| | |
|---|---|
| **한눈에 보여요** | 일하는 중, 허락 필요, 끝남이 왼쪽 목록에 바로 보입니다. 탭으로도, 격자로도 봅니다. |
| **파일도 바로 봐요** | 왼쪽 [파일]에서 누르면 가운데에 보입니다. 마크다운, 한글(hwp·hwpx), 엑셀, 워드, pdf, 웹 페이지, 그림, 영상까지. AI가 바꾼 줄은 색으로 보입니다. |
| **한도에 걸려도 이어 가요** | 한 AI가 사용량 한도에 걸리면, 허락을 받고 다른 AI가 하던 일을 이어받습니다. |
| **조용해요** | 다른 창을 보는 동안 일이 끝나거나 결정이 필요할 때만 알려 줍니다. |
| **말로 시켜요** | F2(맥북은 fn+F2)를 누른 채 말하면 받아써 줍니다. 소리는 내 컴퓨터 안에서만 처리합니다. |
| **가벼워요** | 안 보는 화면은 쉬고, 끝없이 도는 효과가 없습니다. 왼쪽 아래 곰이 컴퓨터가 얼마나 바쁜지 알려 줍니다. |
| **그냥 터미널로도 좋아요** | AI가 없어도 PowerShell, 명령 프롬프트, Git Bash(맥은 zsh)를 여러 개 띄워 쓸 수 있습니다. |

![다크 모드와 화이트 모드](docs/images/themes-ko.png)

<sub>그림은 예시 프로젝트와 예시 대화로 만들었습니다.</sub>

## 시작하기

### Windows: [⬇ Microsoft Store에서 받기](https://apps.microsoft.com/detail/9P2RXMJFSQXM)

**이 방법을 권합니다.** Microsoft의 심사를 거쳤고, 새 버전도 Store가 알아서 받아 줍니다.

설치 파일로 받고 싶으면 [GitHub에서 내려받기](https://github.com/akaz01/grizz/releases/latest)에서 `Grizz-Setup-….exe`를 받아 실행하세요. 새 버전이 나오면 앱이 알려 줍니다. 쓰던 프로젝트 목록과 설정은 Store판을 처음 켤 때 가져오며, 둘 중 하나만 켜 두세요. 두 판의 코드는 같고, Store판은 Microsoft가 서명합니다.

> [!NOTE]
> 설치 파일에는 아직 코드 서명이 없어서 Windows가 “PC 보호” 창을 띄울 수 있습니다. 위 주소에서 받은 파일이 맞는지 확인한 뒤 **추가 정보 → 실행**을 누르면 설치됩니다.

### Mac: [⬇ GitHub에서 내려받기](https://github.com/akaz01/grizz/releases/latest)

**Apple 칩(M1 이후) 맥과 macOS 13.3 이상**이 필요합니다. 인텔 맥에서는 되지 않습니다.

1. 위 페이지의 Assets에서 `Grizz-….dmg`를 받아 엽니다.
2. Grizz를 **응용 프로그램** 폴더로 끌어다 놓고 거기서 켭니다.

Apple의 개발자 서명과 공증을 받은 파일입니다. 새 버전이 나오면 앱이 알려 줍니다.

> [!NOTE]
> 맥용은 이제 막 나온 초기 버전입니다. macOS 27에서만 켜 보았고, 받아쓰기는 실제 마이크로 충분히 시험하지 못했습니다. 맥에서는 agy(Gemini)를 터미널에서 쓸 수 있지만, Orchestrator나 일꾼으로는 아직 고를 수 없습니다.

**필요한 것**
- Windows 11 64비트(Windows 10은 아직 시험하지 않았습니다), 또는 macOS 13.3 이상의 Apple 칩 맥. Linux는 아직 지원하지 않습니다
- git: Windows는 [Git for Windows](https://git-scm.com/download/win), 맥은 터미널에서 `xcode-select --install`
- 쓰고 싶은 AI 도구: Claude Code, Codex CLI, agy(Gemini). **각자의 계정과 요금제로 따로 설치하고 로그인해야 합니다.**

**처음 5분**
1. **폴더 추가**를 눌러 프로젝트를 엽니다.
2. **+** 로 터미널을 열고 평소처럼 `claude`, `codex`, `agy`를 켭니다.
3. 일을 나눠 맡기고 싶으면 오른쪽 위 **Orchestrator**를 누르고 할 일을 말합니다.

## 단축키

| Windows | Mac | 하는 일 |
|---|---|---|
| `Ctrl`+`1`~`8` | `⌘`+`1`~`8` | 그 번호의 터미널로 |
| `Ctrl`+`.` | `⌘`+`.` | 다음 확인할 것으로 (허락 필요 · 끝남) |
| `Ctrl`+`Shift`+`G` | `⌘`+`⇧`+`G` | 탭 보기 ↔ 격자 보기 |
| `Ctrl`+`Shift`+`E` | `⌘`+`⇧`+`E` | 왼쪽 목록: 터미널 ↔ 파일 |
| `Ctrl`+`Shift`+`O` | `⌘`+`⇧`+`O` | Orchestrator 열기·닫기 |
| `Ctrl`+`Shift`+`F` | `⌘`+`F` | 터미널에서 글자 찾기 |
| `F2` 누른 채 | `F2` 누른 채 (맥북은 `fn`+`F2`) | 말로 입력 |
| `F1` | `⌘`+`/` | 모든 단축키 보기 |

## 개인정보

- Grizz는 사용 기록을 모으거나 보내지 않습니다.
- 인터넷은 새 버전을 확인할 때(GitHub, Store판은 빼고)와 받아쓰기 모델을 내려받을 때(Hugging Face, 약 547MB, 누를 때만) 씁니다.
- 터미널에서 켠 AI 도구는 각 회사의 서비스와 직접 통신하며, 그 회사의 약관을 따릅니다.

자세한 내용은 [개인정보 안내](docs/privacy.md)에 있습니다.

Orchestrator가 언제 물을지는 세 가지 방식 가운데 고를 수 있습니다. 방식마다 묻는 것과 막지 못하는 것은 [보안 구조](docs/security-model.md#한국어)에 표로 적었습니다. 빈틈을 찾으면 [비공개로 알려 주세요](SECURITY.md).

> [!IMPORTANT]
> AI가 시킨 명령은 내 컴퓨터에서 실제로 실행됩니다. 허락을 묻는 명령을 읽고 누르고, 중요한 폴더는 git으로 관리하세요. 여러 AI를 함께 쓰면 사용량도 그만큼 더 듭니다.

<details>
<summary><b>만드는 사람을 위해</b></summary>

<br>

코드에서 바로 켜기 (Node.js 24)

```powershell
git clone https://github.com/akaz01/grizz.git
cd grizz
npm ci
npm run dev
```

검사와 만들기

```powershell
npm run typecheck   # 형 검사
npm run lint        # 규칙 검사
npm test            # 단위 시험
npm run test:e2e    # 실제 앱을 띄우는 시험 (Windows, AI 사용량을 쓰지 않음)
npm run dist        # 설치 파일 만들기
```

`npm run dist`를 하기 전에 `npm run fetch:whisper`로 받아쓰기 엔진을 한 번 받아 두세요. 개발 실행과 단위 시험에는 없어도 됩니다.

맥용 코드는 아직 [`feat/macos`](https://github.com/akaz01/grizz/tree/feat/macos) 가지에 따로 있습니다.

함께하는 방법은 [CONTRIBUTING.md](CONTRIBUTING.md), 배포 방법은 [docs/release.md](docs/release.md)에 있습니다.

</details>

## 사용 허가

[MIT](LICENSE) · [코드 서명 정책](docs/code-signing-policy.md)

<sub>Claude, Codex, Gemini는 각 회사의 상표입니다. Grizz는 Anthropic, OpenAI, Google과 관계없는 독립 프로젝트입니다.</sub>
