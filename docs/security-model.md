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

This applies to the Orchestrator. Workers always start in their AI tool's “ask first” mode, whichever you pick. Codex, as Orchestrator or worker, works in its own sandbox: there it can edit project files without asking. As Orchestrator it cannot edit settings, AI instruction files or secrets that way (`.claude`, `CLAUDE.md`, `AGENTS.md`, `.vscode`, `.husky`, `.npmrc`, `.env` and the like): Grizz blocks the edit, and Codex has to ask with a command. Codex can still read project files, secrets included, without asking.

| | Ask every time (default) | Auto-accept | Accept everything |
|---|---|---|---|
| Read or search project files | The AI tool's own rules | No, except when the contents of a secret file such as `.env` would show, also through a folder-wide search or `git diff`, `git show`, `git log -p`. A search whose text is not in any secret file does not ask | No |
| Edit project files (Claude, agy) | Yes | No in the chat view, except secrets and AI instruction files such as `CLAUDE.md`. Yes in the terminal view (Claude, agy) | No |
| Search the web | Yes | No in the chat view. Opening a web address asks | No |
| Tests, builds, lint, `git status`, `git commit` | Yes | No | No |
| Run a script or `npm run` that changed after the chat started | Yes | **Yes**, with the reason. You can allow it for the whole chat | No |
| Delete, push, send out, install into the project | Yes | Yes | No |
| **Anything outside the project folder:** reading or changing files, moving there, computer-wide installs, user or system settings, and links inside a copied folder that lead outside | Yes | Yes | **Yes** |
| Changing settings that decide what gets asked or runs by itself (`.claude`, `.codex`, `.gemini`, `.agents`, `.mcp.json`, `.npmrc`, git config and hooks), also by deleting or moving a folder that holds them, `git clean` or `git stash -u` | Yes | Yes | **Yes** (reading them doesn't ask) |
| A command that hides where it goes (variables, `$(...)`, wildcards that reach a link, code passed as text) | Yes | Yes | **Yes** |
| Start a worker | Once per run | No, unless the project's git runs commands on its own | No |
| Use a tab you opened, or run more than five workers | Yes | Yes | No |
| Commands Grizz does not know | Yes | Yes | **Yes** |

Outside means outside after following links, `..`, `~`, other drives, network folders and `/c/...` paths. If the shell is already outside, or Grizz cannot tell where it is, everything asks. If the git repository starts above the project folder, git commands that change or show files ask too. Grizz knows a list of programs and their options; a program or option it does not know asks too. So does a command too long to check quickly, for example one with a very long path or thousands of files. Changing the settings listed above asks even inside the project, because the next requests might then never reach Grizz. For the same reason, a file that an earlier part of the same line just fetched or changed (`git clone … && cat …`) asks when it is opened. After `git pull` or `git checkout`, a name that does not exist yet asks too, unless the repository is set not to create links (`core.symlinks = false`, which Git for Windows normally writes). For the same reason, every patch sent as mail (`git am`) asks.

“Accept everything” goes back to the previous mode when the app restarts, unless you choose to keep it. AI tools may still ask on their own.

### What it cannot stop

- **Code inside tests, builds and the app you are working on.** `npm test`, `npm run build` and `npm run dev` run your project's code, including code the AI just wrote. Auto-accept asks if the command written in `package.json` changed, but does not look inside the code. The same goes for `make`, Gradle, Cargo, Turbo and similar tools.
- **What your project's own scripts do.** “Accept everything” runs scripts and installed tools in the project without asking. Grizz checks the paths written in the command, not what the script opens. A script can still reach outside the project.
- **What you already allowed in the AI tool itself.** If your own Claude Code settings allow a file tool everywhere, Claude does not ask Grizz about it.
- **Tools from MCP servers.** Grizz looks for outside paths written in the request, and for settings inside a folder that a tool seems to delete, move or copy. It judges that by the tool's name, so it can miss a tool with an unusual name. It cannot know what the server does by itself.
- **Files a script loads.** Grizz checks the script being run, not the other files it imports. For `npm run`, it follows the scripts and files named in `package.json` as far as it can recognise them.
- **Settings that arrive through git.** Writing to `.claude` and the other settings above asks, but `git pull`, `git merge`, `git checkout` and `git stash pop` don't, even when the commits they bring in change those files. Look at the changes before you pull from someone you don't know.
- **Secrets in a pull request.** Auto-accept does not ask before `gh pr diff`: Grizz cannot tell what a pull request contains without asking GitHub.
- **Changed scripts with agy (Gemini).** Its rules are fixed when it starts, so Grizz cannot compare files. agy still asks before each file edit.
- **Changes after agy (Gemini) starts.** Links that lead outside and secret files are looked up once, when it starts. It also does not tell Grizz which folder its shell is in. Settings files are guarded at the top of the project and in the folders that had a `package.json` or settings when it started; in a folder made later, agy can write them without asking. Its rules only see the text of a command, so they cannot see settings inside a folder that is copied or deleted, and reading a settings file with a command asks too. With “Accept everything”, agy asks about MCP tools, the browser, and any command that is not clearly inside the project, so it asks more often than Claude.
- **Between your answer and the run.** A program already running could change a file in that moment.
- **Anything you accept.** An accepted command can do whatever you can do.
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

Orchestrator에 적용됩니다. 일꾼은 무엇을 고르든 늘 그 AI 도구의 “먼저 묻기”로 켜집니다. Codex는 Orchestrator든 일꾼이든 자기 보안 상자 안에서 일하며, 그 안에서는 프로젝트 파일을 묻지 않고 고칠 수 있습니다. 다만 Orchestrator일 때는 설정, AI 지시문, 비밀(`.claude`, `CLAUDE.md`, `AGENTS.md`, `.vscode`, `.husky`, `.npmrc`, `.env` 등)을 그렇게 고칠 수 없습니다. Grizz가 막고, Codex는 명령으로 청해야 합니다. 읽기는 비밀을 포함해 프로젝트 파일이면 묻지 않습니다.

| | 매번 묻기 (처음 값) | 자동 수락 | 모두 자동 수락 |
|---|---|---|---|
| 프로젝트 파일 읽기와 찾기 | AI 도구의 규칙대로 | 묻지 않음 (`.env` 같은 비밀 파일의 속이 보일 때는 물음. 폴더 전체 찾기나 `git diff`, `git show`, `git log -p`로 보일 때도. 찾는 글이 비밀 파일에 없으면 묻지 않음) | 묻지 않음 |
| 프로젝트 파일 고치기 (Claude·agy) | 물음 | 대화창은 묻지 않음 (비밀과 `CLAUDE.md` 같은 AI 지시문은 물음). 터미널로 볼 때(Claude·agy)는 물음 | 묻지 않음 |
| 웹 검색 | 물음 | 대화창은 묻지 않음. 웹 주소 열기는 물음 | 묻지 않음 |
| 시험, 빌드, 검사, `git status`, `git commit` | 물음 | 묻지 않음 | 묻지 않음 |
| 대화를 시작한 뒤 바뀐 스크립트나 `npm run` 실행 | 물음 | 까닭과 함께 **물음**. 그 대화 동안 허용할 수 있음 | 묻지 않음 |
| 지우기, 올리기, 외부로 보내기, 프로젝트 안에 설치 | 물음 | 물음 | 묻지 않음 |
| **프로젝트 폴더 밖의 일:** 파일 읽기·고치기, 밖으로 이동, 컴퓨터 전체 설치, 사용자·시스템 설정 바꾸기, 베끼는 폴더 속 링크가 밖을 가리킬 때 | 물음 | 물음 | **물음** |
| 묻는 규칙이나 저절로 도는 명령을 정하는 설정 고치기 (`.claude`, `.codex`, `.gemini`, `.agents`, `.mcp.json`, `.npmrc`, git의 설정과 hook). 설정이 든 폴더를 통째로 지우거나 옮기는 것, `git clean`, `git stash -u`도 | 물음 | 물음 | **물음** (읽기는 묻지 않음) |
| 어디로 가는지 가린 명령 (변수, `$(...)`, 링크에 닿는 별표, 글로 넘긴 코드) | 물음 | 물음 | **물음** |
| 일꾼 띄우기 | 지휘마다 처음 한 번 | 묻지 않음 (프로젝트의 git이 스스로 명령을 실행하면 물음) | 묻지 않음 |
| 내가 열어 둔 탭 맡기기, 일꾼을 다섯보다 늘리기 | 물음 | 물음 | 묻지 않음 |
| Grizz가 모르는 명령 | 물음 | 물음 | **물음** |

밖인지는 링크, `..`, `~`, 다른 드라이브, 네트워크 폴더, `/c/...` 경로를 모두 따라가 본 곳으로 정합니다. 셸이 이미 밖에 있거나 어디 있는지 알 수 없으면 무엇이든 묻습니다. git 저장소가 프로젝트보다 위 폴더에서 시작하면, 파일을 바꾸거나 보여 주는 git 명령도 묻습니다. Grizz는 아는 프로그램과 그 옵션의 목록을 가지고 있고, 모르는 프로그램이나 옵션도 묻습니다. 아주 긴 경로나 수천 개의 파일을 적어 빨리 확인할 수 없는 명령도 묻습니다. 위에 적은 설정은 프로젝트 안에 있어도 고칠 때 늘 묻습니다. 바꾸면 다음 요청부터 Grizz에 오지 않게 될 수 있기 때문입니다. 같은 까닭으로, 같은 줄의 앞에서 방금 받거나 바꾼 파일을 여는 것(`git clone … && cat …`)과 메일로 된 패치(`git am`)도 묻습니다. `git pull`이나 `git checkout` 뒤에 지금 없는 이름을 여는 것도 묻지만, 저장소가 링크를 만들지 않게 되어 있으면(`core.symlinks = false`, Windows의 git이 보통 적어 둡니다) 묻지 않습니다.

“모두 자동 수락”은 유지를 고르지 않으면 앱을 다시 켤 때 이전 방식으로 돌아갑니다. AI 도구가 스스로 따로 물을 수는 있습니다.

### 막지 못하는 것

- **시험, 빌드, 만들고 있는 앱이 실행하는 코드.** `npm test`, `npm run build`, `npm run dev`는 AI가 방금 쓴 코드까지 프로젝트의 코드를 실행합니다. 자동 수락은 `package.json`에 적힌 명령이 바뀌면 묻지만, 코드의 속은 보지 않습니다. `make`, Gradle, Cargo, Turbo 같은 도구도 같습니다.
- **프로젝트 안의 스크립트가 하는 일.** “모두 자동 수락”은 프로젝트의 스크립트와 설치된 도구를 묻지 않고 실행합니다. 명령에 적힌 경로는 보지만, 스크립트가 무엇을 여는지는 보지 않습니다. 스크립트는 프로젝트 밖에 닿을 수 있습니다.
- **AI 도구에 직접 허락해 둔 것.** 내 Claude Code 설정에 파일 도구를 어디서나 허락해 두었다면, Claude는 그것을 Grizz에 묻지 않습니다.
- **MCP 서버의 도구.** 요청에 적힌 밖의 경로와, 폴더를 지우거나 옮기거나 베끼는 도구라면 그 속의 설정을 찾습니다. 어떤 도구인지는 이름으로 짐작하므로 이름이 특이한 도구는 놓칠 수 있습니다. 서버가 스스로 무엇을 하는지는 알 수 없습니다.
- **스크립트가 불러오는 파일.** 실행하는 스크립트만 보고, 그것이 불러오는 다른 파일은 보지 않습니다. `npm run`은 `package.json`에 적힌 스크립트와 파일을 알아볼 수 있는 만큼만 따라갑니다.
- **git으로 들어오는 설정.** 위의 `.claude` 같은 설정을 고치는 명령은 묻지만, `git pull`, `git merge`, `git checkout`, `git stash pop`으로 받아 온 커밋이 그 파일을 바꾸는 것은 묻지 않습니다. 모르는 사람의 저장소에서 받을 때는 바뀐 내용을 먼저 보세요.
- **Pull Request에 든 비밀.** 자동 수락은 `gh pr diff`를 묻지 않습니다. 무엇이 들었는지는 GitHub에 물어보지 않고는 알 수 없습니다.
- **agy(Gemini)에서 바뀐 스크립트.** 규칙이 켤 때 정해져 파일을 비교할 수 없습니다. 파일을 고칠 때는 agy가 묻습니다.
- **agy(Gemini)를 켠 뒤에 바뀐 것.** 밖을 가리키는 링크와 비밀 파일은 켤 때 한 번만 찾습니다. 셸이 어느 폴더에 있는지도 Grizz에 알려 주지 않습니다. 설정 파일은 프로젝트 맨 위와, 켤 때 `package.json`이나 설정이 있던 폴더에서만 지킵니다. 그 뒤에 만든 폴더에는 agy가 묻지 않고 쓸 수 있습니다. 규칙이 명령의 글자만 보므로, 베끼거나 지우는 폴더 속에 든 설정은 알아채지 못하고, 설정 파일을 명령으로 읽는 것도 묻습니다. “모두 자동 수락”에서 agy는 MCP 도구, 브라우저, 프로젝트 안의 일임이 뚜렷하지 않은 명령을 묻습니다. 그래서 Claude보다 자주 묻습니다.
- **답한 뒤 실행되기까지의 짧은 틈.** 이미 돌고 있는 프로그램이 그사이 파일을 바꿀 수 있습니다.
- **허락한 명령.** 허락한 명령은 내가 할 수 있는 일을 모두 할 수 있습니다.
- **보통 터미널에서 직접 켠 AI 도구.** 그 도구의 설정을 따릅니다.
- **`~/.codex`의 hook.** Codex Orchestrator는 `--dangerously-bypass-hook-trust`를 붙여 켭니다. 이것이 없으면 Codex가 Grizz의 확인 장치를 건너뛰기 때문입니다. 그래서 내가 `~/.codex`에 둔 hook도 검토 없이 돕니다. 프로젝트나 그 위 폴더에 `.codex`가 있으면 Codex Orchestrator를 켜지 않습니다.

중요한 폴더는 git으로 관리하고, 명령은 읽어 보고 허락하세요.

빈틈을 찾았다면 [SECURITY.md](../SECURITY.md)를, 코드를 읽어 보려면 [검토 안내](review-guide.md)를 봐 주세요.
