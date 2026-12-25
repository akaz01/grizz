# Privacy policy · 개인정보 안내

Grizz has no accounts, analytics, ads or crash reporting. It does not collect your data, and nothing you type, say or open is sent to the Grizz project.

Grizz에는 계정, 사용 통계, 광고, 오류 자동 보고가 없습니다. 입력한 글, 말한 내용, 연 파일은 Grizz를 만드는 사람에게 전달되지 않습니다.

## When Grizz goes online · 인터넷을 쓰는 때

| When | Where | What is sent |
|---|---|---|
| About 10 seconds after start, then at most once every 12 hours while you use it. A newer version is downloaded in the background and installed only when you click.<br>켠 뒤 약 10초, 그 뒤로는 쓰는 동안 12시간에 한 번까지. 새 버전은 뒤에서 받아 두고, 누를 때만 설치합니다. | GitHub ([privacy](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement)) | A normal download request, which includes your IP address<br>보통의 내려받기 요청 (IP 주소 포함) |
| When you open a web page file (html) in the file viewer and turn on scripts and internet for it. Off by default; no other file type goes online.<br>파일 보기에서 웹 페이지 파일(html)을 열고 "스크립트·인터넷"을 켰을 때. 처음에는 꺼져 있고, 다른 종류의 파일은 인터넷을 쓰지 않습니다. | Whatever sites that page uses<br>그 페이지가 쓰는 사이트 | Whatever that page sends<br>그 페이지가 보내는 내용 |
| When you click download for the speech model<br>받아쓰기 모델 내려받기를 누를 때 | Hugging Face ([privacy](https://huggingface.co/privacy)) | A normal download request, which includes your IP address<br>보통의 내려받기 요청 (IP 주소 포함) |

## Speech · 음성

Recordings are turned into text on your own computer and are not kept.

녹음은 내 컴퓨터 안에서 글로 바꾸며, 저장해 두지 않습니다.

## AI tools · AI 도구

Claude Code, Codex and agy are separate programs that you install and sign in to. What they send is covered by the terms of Anthropic, OpenAI and Google.

Claude Code, Codex, agy는 직접 설치하고 로그인하는 별도 프로그램입니다. 이 도구들이 보내는 내용은 Anthropic, OpenAI, Google의 약관을 따릅니다.

## What Grizz reads and runs on your computer · 내 컴퓨터에서 읽고 실행하는 것

None of this is sent to the Grizz project. 아래의 것은 Grizz를 만드는 사람에게 전달되지 않습니다.

- **AI conversation records.** To continue a conversation after a restart and to show how full it is, Grizz reads the records that Claude Code (`~/.claude`), Codex (`~/.codex`) and agy (`~/.gemini/antigravity-cli`) keep. It does not change them.
  **AI 대화 기록.** 다시 켠 뒤 대화를 이어 가고 대화가 얼마나 찼는지 보여 주려고, Claude Code·Codex·agy가 남긴 기록을 읽습니다. 고치지는 않습니다.
- **Running AI programs.** To tell which AI runs in which terminal, Grizz lists running `codex` and `agy` processes and reads the command line of one started in a Grizz terminal.
  **켜져 있는 AI 프로그램.** 어느 터미널에서 어떤 AI가 도는지 알려고, 켜져 있는 `codex`·`agy`를 찾고 그중 Grizz 터미널에서 켠 것의 명령줄을 읽습니다.
- **Copies of `.env`.** When a worker gets its own folder, `.env` files at the top of the project are copied there so the project can run. They are kept out of the worker's commits. The AI working in that folder may read them, following its own rules, and what it reads goes to its company.
  **`.env` 복사.** 일꾼에게 별도 작업 폴더를 줄 때, 프로젝트가 돌아가도록 맨 위의 `.env` 파일들을 그 폴더에 복사합니다. 일꾼의 커밋에는 들어가지 않습니다. 그 폴더에서 일하는 AI는 자기 규칙에 따라 이 파일을 읽을 수 있고, 읽은 내용은 그 AI의 회사로 갑니다.
- **Pasted pictures** are saved in the project's `.multiterm/pastes` folder, so the AI can open them. They stay until you delete them.
  **붙여넣은 그림**은 AI가 열 수 있게 프로젝트의 `.multiterm/pastes`에 저장하며, 직접 지울 때까지 남습니다.
- **Script fingerprints.** For each Orchestrator conversation, Grizz keeps the `scripts` part of `package.json` and fingerprints (SHA-256) of script files, to notice changes. Other file contents are not kept. They are deleted when you close the Orchestrator tab.
  **스크립트의 지문.** 바뀐 것을 알아보려고, Orchestrator 대화마다 `package.json`의 실행 내용과 스크립트 파일의 지문(SHA-256)을 적어 둡니다. 다른 파일의 내용은 적지 않으며, Orchestrator 탭을 닫으면 지웁니다.
- **Codex hooks.** The Codex Orchestrator is started with `--dangerously-bypass-hook-trust`, so that Codex runs Grizz's command check. Hooks in your own `~/.codex` then run without Codex's review too.
  **Codex hook.** Codex Orchestrator는 Grizz의 명령 확인 장치가 돌도록 `--dangerously-bypass-hook-trust`를 붙여 켭니다. 이때 직접 `~/.codex`에 둔 hook도 Codex의 검토 없이 돕니다.

When it asks you and what it cannot stop: [security model](security-model.md). 언제 묻고 무엇을 막지 못하는지는 [보안 구조](security-model.md#한국어)에 있습니다.

## Microsoft Store version · Store판의 권한

| Permission | Why |
|---|---|
| `runFullTrust` | To open terminals and run programs as you, like the installer version<br>설치판처럼 터미널을 열고 내 권한으로 프로그램을 실행하려고 |
| `internetClient` | The speech model download and web pages you allow<br>받아쓰기 모델 내려받기와, 허락한 웹 페이지 |
| `microphone` | Dictation<br>말로 입력 |

## On your computer · 내 컴퓨터에 남는 것

Settings, the project list, orchestration records and the speech model stay in `%APPDATA%\Grizz`. Orchestration files for a project are kept in its `.multiterm` folder. The Microsoft Store version keeps them in `%USERPROFILE%\.grizz`, is updated by the Store and never checks GitHub for updates. On first start it copies your project list, settings and orchestration records from an existing installation, and shares its speech model. Uninstall Grizz from Windows Settings → Apps; delete these folders if you also want to remove your data.

설정, 프로젝트 목록, 지휘 기록, 받아쓰기 모델은 `%APPDATA%\Grizz`에, 프로젝트별 지휘 파일은 그 프로젝트의 `.multiterm` 폴더에 남습니다. Microsoft Store판은 `%USERPROFILE%\.grizz`에 두고, 업데이트는 Store가 하므로 GitHub에 새 버전을 묻지 않습니다. 처음 켤 때 설치판에서 쓰던 프로젝트 목록, 설정, 지휘 기록을 복사해 오고 받아쓰기 모델은 함께 씁니다. 프로그램은 Windows 설정 → 앱에서 제거하고, 자료까지 지우려면 이 폴더들을 지우세요.
