# 함께 만들기 · Contributing

이슈와 PR은 한국어나 영어로 남겨 주세요. Issues and pull requests are welcome in Korean or English.

## 원칙 · Principles

- **가벼움이 먼저예요.** 출력마다 하는 검사, 계속 도는 타이머, 끝없이 움직이는 효과는 넣지 않아요.
  Light first: no work on every output chunk, no endless timers or animations.
- **화면은 최소한으로.** 화면이 바뀌는 PR에는 전후 그림을 붙여 주세요.
  Keep the UI minimal, and attach before/after screenshots when it changes.
- **특정 AI에 맞추지 않아요.** AI가 몇 개든 되는 화면으로 만들어요.
  Stay AI-neutral.
- **화면의 글은 두 언어로.** `t()`로 감싸고 `src/shared/i18n`의 사전에 영어를 더해요.
  Wrap UI text in `t()` and add the English entry in `src/shared/i18n`.

## 보내기 전에 · Before you open a PR

```powershell
npm run typecheck; npm run lint; npm test; npm run test:e2e
```

버그를 고칠 때는 그 문제를 재현하는 시험을 먼저 더해 주세요. For bug fixes, please add a test that fails without the fix.

## 보안 문제 · Security

공개 이슈로 올리지 말고 GitHub의 Security 탭에서 비공개로 알려 주세요.
Please report vulnerabilities privately through the repository's Security tab, not in a public issue.

방법은 [SECURITY.md](SECURITY.md)에, 권한 코드를 읽어 보고 싶다면 [검토 안내](docs/review-guide.md)에 있어요. 꼭 읽어야 하는 것은 아니에요.
See [SECURITY.md](SECURITY.md), and the optional [review guide](docs/review-guide.md) if you'd like to read the permission code.
