![Grizz — Many panes. One thread.](docs/images/hero-en.png)

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-8468ff" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Windows_11-x64-2b2c33" alt="Windows 11 x64">
  <img src="https://img.shields.io/badge/macOS_13.3%2B-Apple_silicon-2b2c33" alt="macOS 13.3 or later, Apple silicon">
  <img src="https://img.shields.io/badge/status-early-b49bf0" alt="Early version">
</p>

<p align="center">
  <a href="README.md">한국어</a> · <b>English</b> &nbsp;|&nbsp;
  <a href="#get-started">Get started</a> · <a href="#shortcuts">Shortcuts</a> · <a href="#privacy">Privacy</a> · <a href="CONTRIBUTING.md">Contribute</a>
</p>

Run a few AI terminals at once and you end up hunting for the one that finished, or the one still waiting for your OK.<br>
**Grizz is a Windows and Mac app that keeps them in one window, and helps split the work and bring it back together.**

![Say it once, three AIs split the work, an AI that didn’t write it reviews it, and the finished page opens inside Grizz](docs/images/demo-en.gif)

## Why I made it

**I made Grizz because I wanted to use it myself.** I'm not a professional developer. I'm a vibe coder: I build things by telling AI what I want.

Similar tools already existed, but their screens were too complicated, and they felt too heavy for vibe coders who don't know much about development. So I made Grizz **for vibe coders, not professional developers**. It keeps only what you need on screen and explains things in plain words.

## Say it once. It gets split, done and merged.

![You → Orchestrator → Codex, Gemini, Claude → another AI reviews → merge](docs/images/flow-en.png)

Tell the Orchestrator what you want and it hands each part to an AI that suits it. Every worker can use its own git worktree, so they don't collide. Larger changes merge only after **an AI that didn't write them** has reviewed them. You choose who leads and who works.

## Why you might like it

| | |
|---|---|
| **See everything** | Working, waiting for you, or done: it's all in the list. View terminals as tabs or a grid. |
| **Open files in place** | Pick a file on the left and see it in the middle: Markdown, Hangul (hwp/hwpx), Excel, Word, PDF, web pages, pictures and video. Lines the AI changed are colored. |
| **Get past usage limits** | When one AI hits its limit, another can pick up the task, with your permission. |
| **Stay focused** | You're notified only when work finishes or needs a decision while you're looking elsewhere. |
| **Talk to it** | Hold F2 (fn+F2 on a MacBook) and speak. Audio is transcribed on your own computer. |
| **Keep it light** | Hidden terminals rest and nothing animates forever. The bear in the corner shows how busy your PC is. |
| **Use it as a terminal** | No AI needed: run as many PowerShell, Command Prompt and Git Bash sessions (zsh on a Mac) as you like. |

![Dark and light themes](docs/images/themes-en.png)

<sub>Images use a sample project and a sample conversation.</sub>

## Get started

### Windows: [⬇ Get it from Microsoft Store](https://apps.microsoft.com/detail/9P2RXMJFSQXM)

**Recommended.** This version is certified by Microsoft, and the Store keeps it up to date.

Prefer an installer? [Download it from GitHub](https://github.com/akaz01/grizz/releases/latest), get `Grizz-Setup-….exe` and run it. Grizz tells you when a new version is ready. The Store version brings over your projects and settings the first time it starts; keep only one of the two open. Both are built from the same code; Microsoft signs the Store version.

> [!NOTE]
> The installer isn't code-signed yet, so Windows may show a “Windows protected your PC” screen. Make sure the file came from the link above, then choose **More info → Run anyway**.

### Mac: [⬇ Download it from GitHub](https://github.com/akaz01/grizz/releases/latest)

You need a **Mac with Apple silicon (M1 or later) and macOS 13.3 or later**. Intel Macs aren't supported.

1. Under Assets on that page, download `Grizz-….dmg` and open it.
2. Drag Grizz to **Applications** and open it from there.

The app is signed with an Apple Developer ID and notarized by Apple. Grizz tells you when a new version is ready.

> [!NOTE]
> The Mac version is new. It has only been run on macOS 27, and dictation hasn't been fully tested with a real microphone. On a Mac you can use agy (Gemini) in a terminal, but you can't choose it as the Orchestrator or a worker yet.

**You'll need**
- Windows 11, 64-bit (Windows 10 is untested), or a Mac with Apple silicon and macOS 13.3 or later. Linux isn't supported yet
- git: [Git for Windows](https://git-scm.com/download/win), or `xcode-select --install` in Terminal on a Mac
- The AI tools you want: Claude Code, Codex CLI or agy (Gemini), **installed and signed in separately with your own account and plan**

**Your first five minutes**
1. Click **Add folder** to open a project.
2. Press **+** for a terminal and start `claude`, `codex` or `agy` as usual.
3. To hand out work, click **Orchestrator** at the top right and say what you want.

## Shortcuts

| Windows | Mac | Action |
|---|---|---|
| `Ctrl`+`1`–`8` | `⌘`+`1`–`8` | Go to that terminal |
| `Ctrl`+`.` | `⌘`+`.` | Next thing to check (needs your OK, or done) |
| `Ctrl`+`Shift`+`G` | `⌘`+`⇧`+`G` | Switch between tabs and grid |
| `Ctrl`+`Shift`+`E` | `⌘`+`⇧`+`E` | Left list: terminals ↔ files |
| `Ctrl`+`Shift`+`O` | `⌘`+`⇧`+`O` | Show or hide the Orchestrator |
| `Ctrl`+`Shift`+`F` | `⌘`+`F` | Find in terminal |
| Hold `F2` | Hold `F2` (`fn`+`F2` on a MacBook) | Dictate |
| `F1` | `⌘`+`/` | All shortcuts |

## Privacy

- Grizz collects and sends no usage data.
- It goes online to check for updates (GitHub, except the Store version) and, only when you ask, to download the speech model (Hugging Face, about 547 MB).
- AI tools you run in a terminal talk directly to their own services, under those companies' terms.

Details are in the [privacy policy](docs/privacy.md).

You choose how often the Orchestrator asks, from three modes. The [security model](docs/security-model.md) lists what each mode asks about and what Grizz cannot stop. Found a hole? [Report it privately](SECURITY.md).

> [!IMPORTANT]
> Commands from an AI really run on your computer. Read them before you accept, and keep important folders under git. Running several AIs also uses more of each plan's quota.

<details>
<summary><b>Development</b></summary>

<br>

Run from source (Node.js 24)

```powershell
git clone https://github.com/akaz01/grizz.git
cd grizz
npm ci
npm run dev
```

Check and build

```powershell
npm run typecheck
npm run lint
npm test            # unit tests
npm run test:e2e    # drives the real app (Windows; uses no AI quota)
npm run dist        # builds the installer
```

Run `npm run fetch:whisper` once before `npm run dist` to get the speech engine. You don't need it for `npm run dev` or the unit tests.

The Mac code is still on its own branch, [`feat/macos`](https://github.com/akaz01/grizz/tree/feat/macos).

Code comments are in Korean. Issues and pull requests are welcome in English or Korean: see [CONTRIBUTING.md](CONTRIBUTING.md).

</details>

## License

[MIT](LICENSE) · [Code signing policy](docs/code-signing-policy.md)

<sub>Claude, Codex and Gemini are trademarks of their owners. Grizz is an independent project, not affiliated with Anthropic, OpenAI or Google.</sub>
