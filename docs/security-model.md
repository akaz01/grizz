# Security model · 보안 구조

What Grizz reads, runs, sends and keeps, when it asks you, and what it cannot stop. [한국어](#한국어)

Grizz is a terminal workspace: the shells and AI tools inside it run as you, with your files and your permissions. Grizz decides **when to ask you**. It is not a sandbox.

## English

### What it touches

| | What | Why |
|---|---|---|
| **Reads** | Files in the projects you add | File list, previews, git status |
| | Conversation records of Claude Code (`~/.claude`), Codex (`~/.codex`) and agy (`~/.gemini/antigravity-cli`) | To continue a conversation after a restart, and to show how full it is |
| | The names and numbers of running `codex` and `agy` processes, and the command line of one started in a Grizz terminal | To tell which AI is running in which terminal |
| **Runs** | Your shells, `git`, and the AI tools you installed | This is what the app is for |
| | Commands the Orchestrator asks for | Asked first, depending on the mode below |
| | A small PowerShell or Node check before each Orchestrator command | To decide whether to ask you |
| | A speech engine on your computer | Dictation |
| **Sends** | Update checks (installer version only), the speech model download, web pages you allow in the file viewer | See the [privacy policy](privacy.md) |
| | Nothing else by itself. AI tools and commands talk to the internet on their own | |
| **Keeps** | Settings, project list, orchestration records, script fingerprints, workers' separate folders | `%APPDATA%\Grizz`, or `%USERPROFILE%\.grizz` for the Store version |
| | Task files, pasted pictures | `.multiterm` in the project |

### When it asks

This applies to the Orchestrator. Workers always start in their AI tool's “ask first” mode, whichever you pick. Codex, as Orchestrator or worker, works in its own sandbox: there it can edit project files without asking. As Orchestrator it cannot edit AI settings and instruction files such as `.claude` and `CLAUDE.md`; it has to ask you to run a command instead.

| | Ask every time (default) | Auto-accept | Accept everything |
|---|---|---|---|
| Read project files | The AI tool's own rules | No, except secrets such as `.env` | No |
| Edit project files (Claude, agy) | Yes | No in the chat view, except secrets and AI instruction files such as `CLAUDE.md`. Yes in the terminal view (Claude, agy) | No |
| Search the web | Yes | No in the chat view. Opening a web address asks | No |
| Tests, builds, lint, `git status`, `git commit` | Yes | No | No |
| Run a script or `npm run` that changed after the chat started | Yes | **Yes**, with the reason. You can allow it for the whole chat | No |
| Delete, push, install, send out | Yes | Yes | No |
| Anything outside the project folder, including through links inside a copied folder | Yes | Yes | **Yes** |
| Changing settings that decide what gets asked or runs by itself (`.claude`, `.codex`, `.gemini`, `.mcp.json`, `.npmrc`, and everything in `.git` except lock files and commit messages), or deleting or moving a folder that contains them | Yes | Yes | **Yes** (reading them doesn't ask) |
| Start a worker | Once per run | No, unless the project's git runs commands on its own | No |
| Use a tab you opened, or run more than five workers | Yes | Yes | No |
| Commands Grizz does not know | Yes | Yes | No |

“Accept everything” goes back to the previous mode when the app restarts, unless you choose to keep it. AI tools may still ask on their own.

### What it cannot stop

- **Code inside tests, builds and the app you are working on.** `npm test`, `npm run build` and `npm run dev` run your project's code, including code the AI just wrote. Auto-accept asks if the command written in `package.json` changed, but does not look inside the code. The same goes for `make`, Gradle, Cargo, Turbo and similar tools.
- **Programs that leave the project on their own.** Grizz reads the command, so it asks when the command names a place outside the project, moves there, installs for the whole computer, or hides where it goes (for example behind a variable or `$(...)`). It cannot see which files a program opens by itself, and it knows commands that change the whole computer by name, so a tool it has never heard of, or a command deliberately written in unusual shell syntax, can slip through. With agy it reads only the text of the command, so it does not notice a link inside the project that points outside. Other tools (MCP) that delete, move or mirror whole folders are recognized by their names, so one with an unusual name can delete a folder that contains settings without asking.
- **Files a script loads.** Grizz checks the script being run, not the other files it imports. For `npm run`, it follows the scripts and files named in `package.json` as far as it can recognise them.
- **Settings that arrive through git.** Writing to `.claude` and the other settings above asks, but `git pull`, `git merge`, `git checkout` and `git stash pop` don't, even when the commits they bring in change those files. After such a command, Grizz asks when the same line goes on through a folder that isn't there yet (it could arrive as a link to somewhere outside) or applies a patch file. The same goes for a new name in that line, such as `git pull && touch new.txt`. A bare name inside code (`open("new")`) is not noticed. It reads commands inside `sh -c`, loops, git aliases, `git rebase -x`, `uv run python -` and `GIT_EDITOR=...` the same way, but it can't tell which files `npm`, `npx`, `make`, `cargo` or `go` change, so a patch applied after `npm test` is judged by what it says before the command starts. A folder that already exists is trusted, so `git pull && cat src/a.ts` doesn't ask, even though the pull could replace `src` with a link. Look at the changes before you pull from someone you don't know.
- **Secrets under ordinary names.** Auto-accept asks before a folder search, `git diff`, `git blame`, or a formatter that prints files (`prettier` without `--check` or `--write`, `biome`, `ruff check`, and `black --diff`) that would show a secret file such as `.env` or anything kept in a `secrets` folder, and before showing a git object by its number. It recognizes these files by name, so a password inside a file like `notes.txt` is not noticed.
- **Changed scripts with agy (Gemini).** Its rules are fixed when it starts, so Grizz cannot compare files. agy still asks before each file edit.
- **Between your answer and the run.** A program already running could change a file in that moment.
- **Anything you accept.** An accepted command can do whatever you can do.
- **Programs reading each other.** Everything runs as you, so a program in one terminal can look at another one's environment, including the key it uses to talk to Grizz (`mterm`). Commands that need your answer are still asked.
- **AI tools you start yourself** in a normal terminal. They follow their own settings.
- **`~/.codex` hooks.** The Codex Orchestrator starts with `--dangerously-bypass-hook-trust`, because without it Codex skips Grizz's check. This also runs hooks you put in your own `~/.codex` without a review. If the project or a folder above it has a `.codex`, Grizz does not start the Codex Orchestrator there.

Keep important folders under git, and read a command before you accept it.

Found a hole? See [SECURITY.md](../SECURITY.md). Want to read the code? Start with the [review guide](review-guide.md).

---

## 한국어

Grizz가 읽는 것, 실행하는 것, 보내는 것, 남기는 것과, 언제 묻는지, 무엇을 막지 못하는지 적었습니다.

Grizz는 터미널 작업 공간입니다. 그 안의 셸과 AI 도구는 내 파일과 내 권한으로 돕니다. Grizz가 정하는 것은 **언제 나에게 물을지**이고, 프로그램을 가두는 상자는 아닙니다.

### 다루는 것

| | 무엇을 | 왜 |
|---|---|---|
| **읽기** | 추가한 프로젝트의 파일 | 파일 목록, 미리보기, git 상태 |
| | Claude Code(`~/.claude`), Codex(`~/.codex`), agy(`~/.gemini/antigravity-cli`)의 대화 기록 | 다시 켠 뒤 대화를 이어 가고, 대화가 얼마나 찼는지 보여 주려고 |
| | 켜져 있는 `codex`·`agy` 프로그램의 이름과 번호, 그중 Grizz 터미널에서 켠 것의 명령줄 | 어느 터미널에서 어떤 AI가 도는지 알려고 |
| **실행** | 셸, `git`, 직접 설치한 AI 도구 | 이 앱이 하는 일 |
| | Orchestrator가 청한 명령 | 아래의 방식에 따라 먼저 묻습니다 |
| | Orchestrator의 명령마다 도는 작은 확인 프로그램(PowerShell 또는 Node) | 물을지 정하려고 |
| | 내 컴퓨터에서 도는 받아쓰기 엔진 | 말로 입력 |
| **보내기** | 새 버전 확인(설치 파일로 받은 경우만), 받아쓰기 모델 내려받기, 파일 보기에서 허락한 웹 페이지 | [개인정보 안내](privacy.md) 참고 |
| | 스스로 보내는 것은 이것뿐입니다. AI 도구와 명령은 저마다 인터넷을 씁니다 | |
| **남기기** | 설정, 프로젝트 목록, 지휘 기록, 스크립트의 지문, 일꾼의 별도 작업 폴더 | `%APPDATA%\Grizz`, Store판은 `%USERPROFILE%\.grizz` |
| | 작업 지시 파일, 붙여넣은 그림 | 프로젝트의 `.multiterm` |

### 묻는 때

Orchestrator에 적용됩니다. 일꾼은 무엇을 고르든 늘 그 AI 도구의 “먼저 묻기”로 켜집니다. Codex는 Orchestrator든 일꾼이든 자기 보안 상자 안에서 일하며, 그 안에서는 프로젝트 파일을 묻지 않고 고칠 수 있습니다. Orchestrator일 때는 `.claude`, `CLAUDE.md` 같은 AI 설정과 지시 파일을 고치지 못하고, 명령으로 적어 실행해도 되는지 물어야 합니다.

| | 매번 묻기 (처음 값) | 자동 수락 | 모두 자동 수락 |
|---|---|---|---|
| 프로젝트 파일 읽기 | AI 도구의 규칙대로 | 묻지 않음 (`.env` 같은 비밀은 물음) | 묻지 않음 |
| 프로젝트 파일 고치기 (Claude·agy) | 물음 | 대화창은 묻지 않음 (비밀과 `CLAUDE.md` 같은 AI 지시문은 물음). 터미널로 볼 때(Claude·agy)는 물음 | 묻지 않음 |
| 웹 검색 | 물음 | 대화창은 묻지 않음. 웹 주소 열기는 물음 | 묻지 않음 |
| 시험, 빌드, 검사, `git status`, `git commit` | 물음 | 묻지 않음 | 묻지 않음 |
| 대화를 시작한 뒤 바뀐 스크립트나 `npm run` 실행 | 물음 | 까닭과 함께 **물음**. 그 대화 동안 허용할 수 있음 | 묻지 않음 |
| 지우기, 올리기, 설치, 외부로 보내기 | 물음 | 물음 | 묻지 않음 |
| 프로젝트 폴더 밖의 일 (베끼는 폴더 속 링크가 밖을 가리킬 때도) | 물음 | 물음 | **물음** |
| 묻는 규칙이나 저절로 도는 명령을 정하는 설정 고치기 (`.claude`, `.codex`, `.gemini`, `.mcp.json`, `.npmrc`, 그리고 잠금 파일과 커밋 글을 뺀 `.git` 속), 그런 설정이 든 폴더를 지우거나 옮기기 | 물음 | 물음 | **물음** (읽기는 묻지 않음) |
| 일꾼 띄우기 | 지휘마다 처음 한 번 | 묻지 않음 (프로젝트의 git이 스스로 명령을 실행하면 물음) | 묻지 않음 |
| 내가 열어 둔 탭 맡기기, 일꾼을 다섯보다 늘리기 | 물음 | 물음 | 묻지 않음 |
| Grizz가 모르는 명령 | 물음 | 물음 | 묻지 않음 |

“모두 자동 수락”은 유지를 고르지 않으면 앱을 다시 켤 때 이전 방식으로 돌아갑니다. AI 도구가 스스로 따로 물을 수는 있습니다.

### 막지 못하는 것

- **시험, 빌드, 만들고 있는 앱이 실행하는 코드.** `npm test`, `npm run build`, `npm run dev`는 AI가 방금 쓴 코드까지 프로젝트의 코드를 실행합니다. 자동 수락은 `package.json`에 적힌 명령이 바뀌면 묻지만, 코드의 속은 보지 않습니다. `make`, Gradle, Cargo, Turbo 같은 도구도 같습니다.
- **프로그램이 스스로 여는 프로젝트 밖의 파일.** Grizz는 명령을 읽고, 프로젝트 밖의 곳이 적혀 있거나 그리로 옮기거나 컴퓨터 전체에 설치하거나, 변수나 `$(...)`처럼 어디로 가는지 알 수 없게 적혀 있으면 묻습니다. 실행된 프로그램이 스스로 어떤 파일을 여는지는 볼 수 없습니다. 컴퓨터 전체를 바꾸는 명령은 이름으로 알아보므로, 처음 보는 도구나 일부러 꾸민 드문 셸 문법은 놓칠 수 있습니다. agy에서는 명령의 글자만 보므로, 프로젝트 안에 있지만 밖을 가리키는 링크는 알아채지 못합니다. 폴더째 지우거나 옮기거나 똑같이 맞추는 다른 도구(MCP)는 이름으로 알아보므로, 이름이 특이한 도구가 설정이 든 폴더를 지우는 것은 놓칠 수 있습니다.
- **스크립트가 불러오는 파일.** 실행하는 스크립트만 보고, 그것이 불러오는 다른 파일은 보지 않습니다. `npm run`은 `package.json`에 적힌 스크립트와 파일을 알아볼 수 있는 만큼만 따라갑니다.
- **git으로 들어오는 설정.** 위의 `.claude` 같은 설정을 고치는 명령은 묻지만, `git pull`, `git merge`, `git checkout`, `git stash pop`으로 받아 온 커밋이 그 파일을 바꾸는 것은 묻지 않습니다. 그 뒤로 같은 줄에서 지금 없는 폴더를 지나거나(밖을 가리키는 링크로 들어올 수 있습니다) 패치 파일을 적용하면 묻습니다. `git pull && touch new.txt`처럼 그 줄에서 새 이름을 여는 것도 묻습니다. 코드 속에 이름만 적은 것(`open("new")`)은 알아보지 못합니다. `sh -c` 속의 명령, 반복, git의 별명, `git rebase -x`, `uv run python -`, `GIT_EDITOR=...`도 똑같이 봅니다. 다만 `npm`, `npx`, `make`, `cargo`, `go`가 어떤 파일을 고치는지는 알 수 없어서, `npm test` 뒤에 적용하는 패치는 명령을 시작하기 전의 글로 판단합니다. 이미 있는 폴더는 믿으므로, 받은 커밋이 `src`를 링크로 바꿔 놓을 수 있어도 `git pull && cat src/a.ts`는 묻지 않습니다. 모르는 사람의 저장소에서 받을 때는 바뀐 내용을 먼저 보세요.
- **평범한 이름의 파일에 든 비밀.** 폴더 전체 찾기, `git diff`, `git blame`, 파일의 속을 화면에 쓰는 정리 도구(`--check`나 `--write`가 없는 `prettier`, `biome`, `ruff check`, `black --diff`)에 `.env` 같은 비밀 파일이나 `secrets` 폴더 속 파일이 나오면 자동 수락에서도 묻습니다. 파일 이름 대신 git의 내용 번호로 적어도 묻습니다. 이름으로 알아보므로 `notes.txt` 같은 파일에 적은 비밀번호는 알지 못합니다.
- **agy(Gemini)에서 바뀐 스크립트.** 규칙이 켤 때 정해져 파일을 비교할 수 없습니다. 파일을 고칠 때는 agy가 묻습니다.
- **답한 뒤 실행되기까지의 짧은 틈.** 이미 돌고 있는 프로그램이 그사이 파일을 바꿀 수 있습니다.
- **허락한 명령.** 허락한 명령은 내가 할 수 있는 일을 모두 할 수 있습니다.
- **프로그램끼리 들여다보기.** 모두 내 권한으로 돌기 때문에, 한 터미널의 프로그램이 다른 터미널의 환경 변수와 그 안의 Grizz 연결 열쇠(`mterm`)를 볼 수 있습니다. 물어야 하는 명령은 그래도 묻습니다.
- **보통 터미널에서 직접 켠 AI 도구.** 그 도구의 설정을 따릅니다.
- **`~/.codex`의 hook.** Codex Orchestrator는 `--dangerously-bypass-hook-trust`를 붙여 켭니다. 이것이 없으면 Codex가 Grizz의 확인 장치를 건너뛰기 때문입니다. 그래서 내가 `~/.codex`에 둔 hook도 검토 없이 돕니다. 프로젝트나 그 위 폴더에 `.codex`가 있으면 Codex Orchestrator를 켜지 않습니다.

중요한 폴더는 git으로 관리하고, 명령은 읽어 보고 허락하세요.

빈틈을 찾았다면 [SECURITY.md](../SECURITY.md)를, 코드를 읽어 보려면 [검토 안내](review-guide.md)를 봐 주세요.
