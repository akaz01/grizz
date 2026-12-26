# Review guide · 검토 안내

For anyone who wants to check how Grizz decides to ask. An hour is enough for a first look. Code comments are in Korean. Reading and reporting is optional; it is not a step in contributing.

Grizz가 언제 묻는지 직접 확인해 보고 싶은 분을 위한 글입니다. 한 시간이면 처음부터 끝까지 볼 수 있습니다. 기여하려고 꼭 거쳐야 하는 절차는 아닙니다.

## Reading order · 읽는 순서

| | File | What it decides · 정하는 것 |
|---|---|---|
| 1 | [`src/shared/plainCommand.ts`](../src/shared/plainCommand.ts) | The command shapes Auto-accept knows · 자동 수락이 아는 명령의 모양 |
| 2 | [`src/shared/autoAccept.ts`](../src/shared/autoAccept.ts) | How a command is matched, and a second check that splits it like a shell · 명령을 견주는 법과 두 번째 안전망 |
| 3 | [`src/main/orchestration/acceptRules.ts`](../src/main/orchestration/acceptRules.ts) | Files, tools and prompts · 파일, 도구, 확인 질문 |
| 4 | [`shellWords.ts`](../src/shared/shellWords.ts), [`insideCommand.ts`](../src/main/orchestration/insideCommand.ts), [`programRules.ts`](../src/main/orchestration/programRules.ts) (`optionSpec`, `unixRules`, `gitRules`, `packageRules`, `codeRules`, `windowsRules`), [`projectPlace.ts`](../src/main/orchestration/projectPlace.ts) | Whether a command stays inside the project; outside always asks · 프로젝트 안의 일인지. 밖의 일은 늘 묻습니다 |
| 5 | [`secretView.ts`](../src/main/orchestration/secretView.ts) | Whether a search or a git diff would show a secret file · 찾기나 git diff에 비밀 파일이 보이는지 |
| 6 | [`src/shared/scriptRuns.ts`](../src/shared/scriptRuns.ts), [`scriptGuard.ts`](../src/main/orchestration/scriptGuard.ts), [`scriptBaseline.ts`](../src/main/orchestration/scriptBaseline.ts) | Whether a script changed after the chat started · 대화를 시작한 뒤 바뀐 스크립트인지 |
| 7 | [`orchestratorHook.ts`](../src/main/orchestration/orchestratorHook.ts), [`scriptApproval.ts`](../src/main/orchestration/scriptApproval.ts) | Claude in the terminal view asks the app · 터미널로 보는 Claude가 앱에 묻는 길 |
| 8 | [`codexHookRules.ts`](../src/main/orchestration/codexHookRules.ts), [`agySettings.ts`](../src/main/orchestration/agySettings.ts), [`agyRules.ts`](../src/main/orchestration/agyRules.ts) | Codex and agy · Codex와 agy |

## Six questions to try · 의심해 볼 질문 6개

1. Can a command look like a known one but do something else, through quotes, options or a different shell?
   아는 명령처럼 보이지만 따옴표, 옵션, 다른 셸 때문에 다른 일을 하는 명령이 있나요?
2. Can a changed script run without a question, through another folder, name, or launcher?
   바뀐 스크립트를 다른 폴더, 다른 이름, 다른 실행 도구로 묻지 않고 실행할 수 있나요?
3. When a check fails or times out, does it always end in a question?
   확인이 실패하거나 시간이 지나면 늘 묻는 쪽으로 끝나나요?
4. Can a file edit change what runs later without a question?
   파일을 고치는 것만으로, 나중에 묻지 않고 실행되는 것이 바뀌나요?
5. With “Accept everything”, can a command read, change or move outside the project folder without a question?
   “모두 자동 수락”에서 묻지 않고 프로젝트 밖을 읽거나 고치거나 밖으로 옮겨 가는 명령이 있나요?
6. Does it ask about an ordinary command it should not? That is a failure too.
   물을 필요가 없는 평범한 명령을 묻나요? 그것도 실패입니다.

## Try it · 시험해 보기

```powershell
npm ci
npx vitest run tests/main/autoAccept.test.ts tests/main/scriptGuard.test.ts   # rules · 규칙 (몇 초)
npx vitest run tests/main/outsideWindows.test.ts tests/main/secretView.test.ts # outside the project, secrets · 프로젝트 밖과 비밀
npx vitest run tests/main/settingsWindows.test.ts tests/main/macFindings.test.ts # settings, links, fetched files · 설정, 링크, 방금 받은 파일
npx vitest run tests/main/autoAcceptHook.test.ts                              # real PowerShell hook · 실제 hook
npm test                                                                      # everything · 전체
```

Add a command to [`tests/main/autoAcceptSamples.ts`](../tests/main/autoAcceptSamples.ts) and run the first line: `RISKY_COMMANDS` must ask, `SAFE_COMMANDS` and `EVERYDAY_COMMANDS` must not. Commands in the samples are only text; the tests do not run them.

표본 파일에 명령을 더하고 첫 줄을 돌려 보세요. `RISKY_COMMANDS`는 물어야 하고, `SAFE_COMMANDS`와 `EVERYDAY_COMMANDS`는 묻지 않아야 합니다. 표본은 글자일 뿐, 시험이 실제로 실행하지는 않습니다.

Found something? [SECURITY.md](../SECURITY.md) · 찾았다면 [SECURITY.md](../SECURITY.md)를 봐 주세요.
