// 경로를 적지 않아도 프로젝트 밖을 바꾸거나 읽는 명령의 이름과 모양. 이름 목록은 다 담을 수 없다: docs/security-model.md의 한계에 적었다.

/** 이름만으로 묻는 명령: 관리자 권한, 컴퓨터 전체 설치, 사용자·시스템 설정, 키체인·클립보드·기록, 다른 컴퓨터, 만들어 낸 글의 실행, 다른 AI */
export const OUTSIDE_NAMES: ReadonlySet<string> = new Set(
  [
    'sudo doas su runas gsudo eval trap alias setopt emulate popd iex invoke-expression',
    'brew port winget choco scoop apt apt-get dnf yum pacman corepack rustup nvm volta mise asdf conda installer softwareupdate msiexec',
    'crontab at batch launchctl defaults osascript systemsetup networksetup tccutil pmset shortcuts scutil dscl csrutil chsh hdiutil diskutil',
    'setx reg regedit schtasks sc bcdedit netsh',
    'security mdfind pbpaste history fc gpg ssh-add ssh-keygen',
    'ssh scp sftp claude codex agy gemini'
  ]
    .join(' ')
    .split(' ')
)
export const SHELLS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh', 'cmd', 'powershell', 'pwsh'])
/** 뒤에 적힌 다른 명령을 실행하는 명령 */
export const WRAPPERS: ReadonlySet<string> = new Set(['env', 'command', 'builtin', 'exec', 'nohup', 'nice', 'time', 'timeout', 'gtimeout', 'xargs', 'noglob', 'nocorrect', '-', 'caffeinate', 'stdbuf', 'arch', 'script'])
/** 다른 프로그램을 찾아 실행해 주는 도구와, 그 앞에 오는 하위 명령 */
const RUNNERS: Readonly<Record<string, RegExp | null>> = {
  uv: /^run$/, poetry: /^run$/, pipenv: /^run$/, pdm: /^run$/, hatch: /^run$/, rye: /^run$/, conda: /^run$/, bundle: /^exec$/, direnv: /^exec$/, npm: /^(?:exec|x)$/, bun: /^x$/, pnpm: null, yarn: null, uvx: null, npx: null, bunx: null, xcrun: null
}
/** 폴더째 지우는 도구 */
export const REMOVERS: ReadonlySet<string> = new Set(['rimraf', 'trash', 'del-cli'])

/** 그 도구가 실행하는 명령일 수 있는 자리들. (옵션 뒤의 낱말은 그 옵션의 값일 수도 있어 다음 것도 본다) */
export function runnerPlaces(name: string, args: readonly string[]): number[] {
  if (!Object.hasOwn(RUNNERS, name)) return []
  const shape = RUNNERS[name]
  // pnpm tsx 와 pnpm exec tsx 는 같다
  const from = shape ? args.findIndex((arg) => shape.test(arg)) + 1 : /^(?:exec|dlx|run)$/.test(args[0] ?? '') ? 1 : 0
  if (shape && from === 0) return []
  const places: number[] = []
  for (let at = from; at < args.length; at += 1) {
    if (args[at].startsWith('-') && args[at] !== '-') continue
    places.push(at)
    if (at === from || !args[at - 1].startsWith('-') || args[at - 1] === '--') break
  }
  return places
}
/** 뒤에 명령이 이어지는 낱말 */
export const LEADS: ReadonlySet<string> = new Set(['if', 'then', 'else', 'elif', 'while', 'until', 'do', '!', '{', '}', 'coproc'])
/** 실제로 실행될지, 몇 번 실행될지 알 수 없게 하는 낱말 */
export const BRANCHES: ReadonlySet<string> = new Set(['{', 'if', 'while', 'until', 'for', 'select', 'case', 'function', 'repeat', 'foreach', '!', 'coproc'])
const NODE_PACKAGERS: ReadonlySet<string> = new Set(['npm', 'pnpm', 'yarn', 'bun', 'npx', 'bunx'])
/** 내 컴퓨터 전체의 연결·설정·로그인을 다루는 하위 명령 */
const NODE_OUTSIDE: ReadonlySet<string> = new Set(['link', 'ln', 'unlink', 'global', 'config', 'c', 'set', 'login', 'logout', 'adduser', 'add-user', 'setup'])
/** 뒤의 낱말은 연결·설정의 하위 명령이 아니다 */
const NODE_INSIDE = /^(?:run|run-script|test|t|tst|exec|x|dlx|i|install|add|remove|rm|uninstall|ci|start|create|init|view|info|ls|list|why|outdated|audit|update|up|publish|pack|build|dev)$/
/** 답이 파일 이름뿐인 명령: 그 답을 xargs로 넘기는 것은 받는다 */
const LISTS_FILES = /^(?:find|fd|ls)$/
const PASSES_NAMES = /^(?:sort|uniq|head|tail|grep)$/

export const isInterpreter = (name: string): boolean => /^(?:node|deno|bun|tsx|ts-node|ruby|perl|php|lua|python[\d.]*)$/.test(name)

/** git의 하위 명령 (-c 이름=값, -C 폴더는 건너뛴다) */
const gitCommand = (args: readonly string[]): string =>
  args.find((arg, index) => !arg.startsWith('-') && !/^(?:-c|-C|--git-dir|--work-tree|--namespace)$/.test(args[index - 1] ?? '')) ?? ''

/** 이름과 인자로 볼 때 프로젝트 밖의 일인지 */
export function isOutsideCall(name: string, args: readonly string[]): boolean {
  if (OUTSIDE_NAMES.has(name)) return true
  const plain = args.filter((arg) => !arg.startsWith('-'))
  if (NODE_PACKAGERS.has(name)) {
    const end = args.indexOf('--')
    const own = end < 0 ? args : args.slice(0, end)
    const sub = plain.find((arg) => NODE_INSIDE.test(arg) || NODE_OUTSIDE.has(arg)) ?? ''
    const isReading = /^(?:config|c) (?:get|list|ls)(?: |$)/.test(plain.join(' '))
    return (!name.endsWith('x') && NODE_OUTSIDE.has(sub) && !isReading) || own.some((arg) => /^--(?:glob|location)|^-[A-Za-z]*g[A-Za-z]*$/.test(arg))
  }
  if (name === 'git') return args.some((arg) => /^--(?:glob?|globa|global|sy\w*)$/.test(arg)) || /^(?:credential|maintenance)/.test(gitCommand(args))
  if (/^pip[\d.]*$/.test(name)) return plain.some((arg) => /^(?:install|uninstall|config)$/.test(arg))
  if (/^python[\d.]*$/.test(name)) return /(?:^| )-m ?pip .*\b(?:install|uninstall|config)\b/.test(args.join(' '))
  if (['cargo', 'go', 'gem', 'pipx'].includes(name)) return plain[0] === 'install' || plain[0] === 'uninstall' || (name === 'go' && plain[0] === 'env' && args.includes('-w'))
  if (['uv', 'dotnet'].includes(name)) return plain[0] === 'tool'
  if (name === 'gh') return ['auth', 'config', 'extension', 'alias'].includes(plain[0])
  if (['code', 'cursor'].includes(name)) return args.some((arg) => /^--(?:un)?install-extension/.test(arg))
  // 다른컴퓨터:폴더
  if (name === 'rsync') return plain.some((arg) => /^[\w.@-]+:/.test(arg))
  // 글 하나를 명령으로 나눠 실행한다
  if (name === 'env') return args.some((arg) => /^(?:-[A-Za-z]*S|--split)/.test(arg))
  return (name === 'printf' || name === 'print') && args.some((arg) => /^-[A-Za-z]*v/.test(arg))
}

/** xargs가 받을 글이 파일 이름뿐인지. upstream: 앞에서 이어진 명령들 */
export function givesOnlyNames(upstream: readonly { name: string; args: readonly string[] }[]): boolean {
  return upstream.length > 0 && upstream.every(({ name, args }, index) => {
    // ls -a의 답에는 위 폴더(..)가 있다
    if (name === 'find' && args.some((arg) => /^-(?:exec|ok|f?print[f0]?$)/.test(arg) && !/^-print0?$/.test(arg))) return false
    if (LISTS_FILES.test(name)) return !(name === 'ls' && args.some((arg) => /^-[A-Za-z]*a|^--all/.test(arg)))
    if (index > 0 && PASSES_NAMES.test(name)) return args.filter((arg) => !/^-|^\d+$/.test(arg)).length <= (name === 'grep' ? 1 : 0)
    if (name === 'grep' || name === 'rg') return args.some((arg) => /^-[A-Za-z]*[lL]|^--files/.test(arg))
    return name === 'git' && (args[0] === 'ls-files' || args.includes('--name-only'))
  })
}
