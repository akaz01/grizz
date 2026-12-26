// git과 gh가 받을 수 있는 하위 명령과 옵션. (programRules.ts가 모은다)
// 다른 프로그램을 부르는 것(-c, --exec, --upload-pack, bisect run), 다른 저장소나 설정을 쓰는 것(--git-dir, config --global)은 적지 않았으므로 묻는다.
import { statSync } from 'node:fs'
import { win32 } from 'node:path'
import type { ShellWord } from '../../shared/shellWords'
import { isOption, joinSpecs, list, lookablePath, readOptions, textsOf, type OptionSpec, type ProgramPlace, type ProgramRule, type ProgramUse, type ReadOptions } from './optionSpec'
import { couldPickSettings, isPlainPatch } from './guardedSettings'
import { gitGrep } from './unixRules'

const DIFF: OptionSpec = {
  letters: 'pubwazRWs',
  joined: 'UMCB',
  flags: list(`--stat --shortstat --numstat --name-only --name-status --cached --staged --patch --no-patch --no-color --color --word-diff --ignore-all-space --ignore-space-change
    --ignore-blank-lines --ignore-cr-at-eol --no-renames --find-renames --summary --check --minimal --histogram --patience --binary --full-index --no-ext-diff --no-textconv --text --exit-code
    --quiet --raw --compact-summary --function-context --merge-base --patch-with-stat --cc`),
  optional: list('--stat --color --word-diff --abbrev --find-renames --word-diff-regex --submodule --unified'),
  texts: list('-S -G --diff-filter'),
  paths: ['--output'],
  hasNumbers: true
}
const LOG: OptionSpec = joinSpecs(DIFF, {
  letters: 'cmi',
  flags: list(`--oneline --graph --all --decorate --no-decorate --merges --no-merges --first-parent --reverse --follow --tags --branches --remotes --abbrev-commit --no-abbrev-commit
    --left-right --date-order --topo-order --boundary --cherry-pick --cherry --all-match --regexp-ignore-case --not --count`),
  optional: list('--decorate --tags --branches --remotes'),
  joinedTexts: list('--pretty --format --date'),
  texts: list('-n --author --committer --grep --since --until --after --before --max-count --skip')
})
const REFS: OptionSpec = { flags: list('--list --merged --no-merged --contains --no-contains'), texts: list('--sort --format --points-at'), hasNumbers: true }
const SWITCH: OptionSpec = {
  letters: 'fqtdpSWm2',
  flags: list('--force --quiet --track --no-track --detach --ours --theirs --patch --staged --worktree --merge --discard-changes --progress --no-progress --overlay --no-overlay'),
  paths: list('-b -B -c -C -s --create --force-create --orphan --source'),
  takesInput: true
}
const PICK: OptionSpec = { letters: 'nxseq', flags: list('--no-commit --continue --abort --skip --quit --no-edit --edit --allow-empty --keep-redundant-commits --signoff'), texts: list('-m --mainline') }

/** 상태와 이름만 보는 것: 저장소가 프로젝트보다 위에서 시작해도 묻지 않는다 */
export const GIT_READS: Readonly<Record<string, OptionSpec>> = {
  status: { letters: 'sbvuznola', flags: list('--short --branch --porcelain --ignored --long --show-stash --verbose --no-renames --untracked-files'), optional: list('--porcelain --untracked-files --ignored') },
  'rev-parse': { letters: 'q', flags: list('--abbrev-ref --short --verify --show-toplevel --git-dir --absolute-git-dir --show-prefix --show-cdup --is-inside-work-tree --is-bare-repository --symbolic-full-name --quiet --git-common-dir'), optional: list('--short --abbrev-ref') },
  describe: { flags: list('--tags --all --always --long --dirty --contains --exact-match --first-parent'), optional: list('--dirty --abbrev'), texts: list('--match --exclude') },
  'ls-files': { letters: 'comdsuzitvk', flags: list('--others --modified --deleted --cached --stage --exclude-standard --ignored --unmerged --error-unmatch --full-name --directory --killed --deduplicate'), texts: list('-x --exclude'), paths: list('-X --exclude-from') },
  shortlog: { letters: 'snec', flags: list('--summary --numbered --email --all --no-merges'), texts: list('--since --until --author --format'), hasNumbers: true },
  blame: { letters: 'welstnfpCM', flags: list('--porcelain --line-porcelain --show-email --root'), optional: list('--date --abbrev'), texts: list('-L --since') },
  'merge-base': { letters: 'a', flags: list('--all --is-ancestor --octopus --fork-point --independent') },
  'count-objects': { letters: 'vH' },
  'check-ignore': { letters: 'vqn', flags: list('--verbose --quiet --non-matching --no-index') },
  version: { flags: ['--build-options'] }
}
export const GIT_CHANGES: Readonly<Record<string, OptionSpec>> = {
  add: { letters: 'AufpvnNi', flags: list('--all --update --force --patch --intent-to-add --dry-run --verbose --renormalize --ignore-errors --interactive --no-all') },
  am: { letters: '3qs', flags: list('--3way --abort --continue --skip --quit --quiet --signoff --keep-cr') },
  apply: { letters: 'R3v', flags: list('--check --stat --cached --index --reverse --3way --numstat --summary --verbose --recount --reject') },
  archive: { letters: 'v', flags: ['--list'], texts: list('--format --prefix'), paths: list('-o --output') },
  bisect: { flags: ['--no-checkout'] },
  branch: joinSpecs(REFS, {
    letters: 'avrdDmMcCflqit',
    flags: list('--all --remotes --show-current --delete --move --copy --force --unset-upstream --track --no-track --verbose --quiet --edit-description --column'),
    paths: list('-u --set-upstream-to')
  }),
  'cat-file': { letters: 'ptes' },
  checkout: SWITCH,
  cherry: { letters: 'v' },
  'cherry-pick': PICK,
  clean: { letters: 'dfxXnqi', flags: list('--force --dry-run --quiet --interactive'), texts: list('-e --exclude') },
  clone: {
    letters: 'qvn',
    flags: list('--single-branch --no-single-branch --no-checkout --recurse-submodules --bare --quiet --verbose --shallow-submodules --no-tags --progress --sparse'),
    texts: list('--depth --filter --shallow-since'),
    paths: list('-b --branch -o --origin')
  },
  commit: {
    letters: 'aqvsnpei',
    flags: list(`--all --amend --no-edit --edit --no-verify --verify --quiet --signoff --allow-empty --allow-empty-message --verbose --no-gpg-sign --dry-run --patch --only --include --reset-author --short --status --no-status`),
    texts: list('-m -C -c --message --author --date --fixup --squash --reuse-message --reedit-message --trailer --cleanup'),
    paths: list('-F --file'),
    readsInput: list('-F --file')
  },
  diff: DIFF,
  fetch: { letters: 'apqvtfPkn', flags: list('--all --prune --tags --no-tags --force --quiet --verbose --unshallow --dry-run --prune-tags --multiple --progress --recurse-submodules'), texts: list('--depth --deepen --shallow-since -j --jobs') },
  'for-each-ref': REFS,
  'format-patch': joinSpecs(DIFF, { letters: 'k', flags: list('--stdout --cover-letter --numbered --root'), paths: list('-o --output-directory'), texts: ['--subject-prefix'] }),
  fsck: { flags: list('--full --strict --no-dangling --unreachable --lost-found') },
  gc: { letters: 'q', flags: list('--aggressive --auto --quiet --no-prune'), optional: ['--prune'] },
  init: { letters: 'q', flags: list('--quiet --bare'), paths: list('-b --initial-branch') },
  log: LOG,
  'ls-remote': { letters: 'htq', flags: list('--heads --tags --refs --get-url --exit-code --symref --quiet --branches') },
  'ls-tree': { letters: 'rdtlz', flags: list('--name-only --name-status --full-name --full-tree --long') },
  merge: { letters: 'nqve', flags: list('--no-ff --ff-only --ff --squash --no-squash --abort --continue --quit --no-commit --commit --no-edit --edit --allow-unrelated-histories --autostash --stat --no-stat --quiet --verbose'), texts: list('-m --message'), paths: list('-F --file') },
  mv: { letters: 'fkvn', flags: list('--force --dry-run --verbose') },
  prune: { letters: 'nv', flags: ['--dry-run'], texts: ['--expire'] },
  pull: { letters: 'rqvftpn', flags: list('--rebase --no-rebase --ff-only --ff --no-ff --all --tags --no-tags --autostash --no-autostash --prune --quiet --verbose --no-edit --squash --allow-unrelated-histories --unshallow'), optional: ['--rebase'], texts: ['--depth'] },
  push: {
    letters: 'ufnqvd46',
    flags: list('--force --force-with-lease --force-if-includes --tags --follow-tags --set-upstream --delete --all --branches --dry-run --no-verify --quiet --verbose --prune --mirror --atomic --progress --porcelain'),
    optional: ['--force-with-lease'],
    texts: list('-o --push-option')
  },
  'range-diff': DIFF,
  rebase: { letters: 'iqvf', flags: list('--interactive --continue --abort --skip --quit --autostash --no-autostash --autosquash --no-autosquash --rebase-merges --root --keep-empty --update-refs --force-rebase --quiet --stat --reapply-cherry-picks'), paths: ['--onto'] },
  reflog: LOG,
  reset: { letters: 'qpN', flags: list('--hard --soft --mixed --merge --keep --quiet --patch') },
  restore: SWITCH,
  'rev-list': LOG,
  revert: PICK,
  rm: { letters: 'rfqn', flags: list('--cached --force --quiet --dry-run --ignore-unmatch') },
  show: LOG,
  'show-branch': { letters: 'ar', flags: list('--all --remotes --current') },
  'show-ref': { letters: 'dqs', flags: list('--heads --branches --tags --verify --quiet --hash --head') },
  stash: joinSpecs(DIFF, { letters: 'kqS', flags: list('--include-untracked --all --keep-index --no-keep-index --index --staged --quiet'), texts: list('-m --message') }),
  submodule: { letters: 'qfb', flags: list('--init --recursive --remote --quiet --force --merge --rebase --all --cached'), texts: ['--depth'] },
  switch: SWITCH,
  tag: joinSpecs(REFS, { letters: 'adfln', flags: list('--annotate --delete --force'), optional: ['--column'], texts: list('-m --message'), paths: list('-F --file') }),
  whatchanged: LOG
}

/** 다른 프로그램을 부르는 주소 (ext::sh -c …) */
const TRANSPORT = /^[A-Za-z0-9+.-]+::|^(?:file|ext|fd):/i
/** 다른 프로그램을 부르거나 다른 곳을 가리키게 하지 않는 저장소 설정 */
const GIT_PLAIN_KEY = /^(?:user\.(?:name|email)|pull\.(?:rebase|ff)|push\.(?:default|autosetupremote|followtags)|core\.(?:autocrlf|eol|safecrlf|filemode|ignorecase|quotepath|longpaths)|branch\..+\.(?:merge|rebase)|fetch\.prune|rebase\.autostash|merge\.ff)$/i

const GIT_KNOWN_KEY = /^(?:user\.(?:name|email)|remote\.[^.]+\.(?:url|fetch|pushurl)|(?:branch|core|init|pull|push|merge|rebase|fetch|commit|tag|diff|log|status)\..+)$/i

const config: ProgramRule = (args) => {
  const read = readOptions(args, { letters: 'l', flags: list('--get --get-all --local --unset --list --show-origin --name-only --add') })
  if (!read) return null
  const isWriting = read.given.has('--unset') || read.given.has('--add')
  // 목록은 사용자의 전체 설정(토큰이 든 주소 등)까지 보여 준다
  if (read.given.has('-l') || read.given.has('--list') || read.names[0] === 'list') return read.given.has('--local') ? { words: [], repository: 'reads' } : null
  const isWord = ['get', 'set', 'unset'].includes(read.names[0])
  const [key, ...values] = isWord ? read.names.slice(1) : read.names
  if (!key) return null
  // 사용자의 전체 설정에는 토큰도 있다: 아는 이름이거나 이 저장소의 설정일 때만
  if (values.length === 0 && !isWriting && read.names[0] !== 'unset') return GIT_KNOWN_KEY.test(key) || read.given.has('--local') ? { words: [], repository: 'reads' } : null
  return GIT_PLAIN_KEY.test(key) ? { words: values, repository: 'changes' } : null
}

/** 첫 이름이 하위 명령인 것들: 다른 프로그램을 부르거나 이름만으로 밖의 폴더를 찾는 것은 뺀다 */
const GIT_INNER: Readonly<Record<string, readonly string[]>> = {
  bisect: list('start good bad old new skip reset log'),
  submodule: list('status update init add sync deinit summary'),
  stash: list('push pop apply drop list show clear branch create store save'),
  reflog: list('show expire delete exists')
}

const remote: ProgramRule = (args) => {
  const read = readOptions(args, { letters: 'vftpn', flags: list('--verbose --all --push --add --delete --tags --no-tags --dry-run'), texts: ['-m'] })
  if (!read || (read.names[0] !== undefined && !list('add set-url get-url remove rm rename show prune update set-head set-branches').includes(read.names[0]))) return null
  return { words: read.names, repository: read.names.length > 0 ? 'changes' : 'reads' }
}
/** 새로 받은 저장소가 놓이는 이름: 적지 않으면 주소의 끝 이름 (.git이나 .bundle은 뗀다) */
export const repositoryName = (address: string): string =>
  (
    address
      .replace(/[\\/]+$/, '')
      .replace(/[\\/]\.git$/, '')
      .split(/[\\/:]/)
      .pop() ?? ''
  ).replace(/\.(?:git|bundle)$/, '')
const withRepositoryNames = (names: readonly string[]): string[] => [...names, ...names.map(repositoryName).filter(Boolean)]

/** 적은 패치들을 모두 읽을 수 있고, 묻는 규칙을 정하는 설정을 고치지 않는지 (표준 입력의 패치는 볼 수 없다) */
const arePlainPatches = (names: readonly string[], { places, shell }: ProgramPlace): boolean =>
  names.length > 0 &&
  names.every((name) =>
    places.every((folder) => {
      const path = lookablePath(folder, name, shell)
      return path !== null && isPlainPatch(path)
    })
  )

/** log와 status가 이름뿐 아니라 파일의 속까지 보여 주게 하는 옵션 */
const SHOWS_CONTENTS = list('-p -u -U --patch --cc -c --binary --patch-with-stat --unified')
const showsContents = (sub: string, given: ReadonlySet<string>): boolean => (sub === 'status' ? given.has('-v') || given.has('--verbose') : SHOWS_CONTENTS.some((name) => given.has(name)))
function isLinkedWorktree(folder: string | null): boolean {
  try {
    return folder !== null && statSync(win32.join(folder, '.git')).isFile()
  } catch {
    return false
  }
}

/** remove·move는 폴더의 이름 끝만 적어도 밖의 작업 폴더를 찾아 지운다 */
const worktree: ProgramRule = (args, place) => {
  const read = readOptions(args, { letters: 'fdvn', flags: list('--force --detach --porcelain --verbose --no-checkout --lock --dry-run'), paths: list('-b -B') })
  const [sub, target] = read?.names ?? []
  if (!read || !['list', 'add', 'remove', 'prune'].includes(sub)) return null
  if (sub === 'prune') return null
  // 적은 이름이 프로젝트 안의 진짜 작업 폴더(.git 파일이 있다)일 때만
  if (sub === 'remove' && !place.places.every((folder) => isLinkedWorktree(lookablePath(folder, target ?? '', place.shell)))) return null
  return { words: [...read.checked, ...read.names.slice(1)], repository: 'changes' }
}

function deepOf(sub: string, { given, names }: ReadOptions, place: ProgramPlace): Pick<ProgramUse, 'deep' | 'skipsModules'> {
  const isWhole = ['-A', '--all', '-a'].some((name) => given.has(name))
  if (sub === 'mv') return { deep: names }
  // 링크 너머의 파일까지 담거나 지운다
  if (sub === 'add' && (isWhole || names.length > 0)) return { deep: isWhole || names.includes(':/') ? [place.project] : names, skipsModules: true }
  const isStashingNew = sub === 'stash' && ['-u', '-a', '--include-untracked', '--all'].some((name) => given.has(name))
  return sub === 'clean' || isStashingNew ? { deep: [place.project], skipsModules: true } : {}
}

function gitUse(sub: string, args: readonly ShellWord[], place: ProgramPlace): ProgramUse | null {
  if (sub === 'config') return config(args, place)
  if (sub === 'remote') return remote(args, place)
  if (sub === 'worktree') return worktree(args, place)
  if (sub === 'grep') {
    const use = gitGrep(args, place)
    return use && { ...use, repository: 'changes' }
  }
  const isReading = Object.hasOwn(GIT_READS, sub)
  if (!isReading && !Object.hasOwn(GIT_CHANGES, sub)) return null
  const read = readOptions(args, isReading ? GIT_READS[sub] : GIT_CHANGES[sub])
  if (!read) return null
  if (sub in GIT_INNER && read.names[0] !== undefined && !GIT_INNER[sub].includes(read.names[0])) return null
  const isResuming = ['--abort', '--continue', '--skip', '--quit'].some((name) => read.given.has(name))
  // 메일로 된 패치는 글자를 바꿔(base64 등) 고칠 파일의 이름을 숨길 수 있다
  if ((sub === 'am' && !isResuming) || (sub === 'apply' && !arePlainPatches(read.names, place))) return null
  // 맨 위 폴더를 뜻하는 git의 표기
  const isMakingFolder = sub === 'clone' || (sub === 'submodule' && read.names[0] === 'add')
  const words = [...read.checked, ...(isMakingFolder ? withRepositoryNames(read.names) : read.names)].filter((word) => word !== ':/' && word !== '-')
  const showsNames = (isReading || sub === 'log') && !showsContents(sub, read.given)
  return { words, repository: showsNames ? 'reads' : 'changes', ...deepOf(sub, read, place) }
}

export const git: ProgramRule = (args, place) => {
  const words = textsOf(args)
  if (words.some((word) => TRANSPORT.test(word))) return null
  let folder: string | undefined
  let at = 0
  for (; at < words.length && isOption(words[at]); at++) {
    if (words[at] === '-C' && folder === undefined && words[at + 1] !== undefined) folder = words[++at]
    else if (/^--(?:version|help)$/.test(words[at])) return { words: [] }
    else if (!/^(?:--no-pager|--paginate|-p|-P|--no-optional-locks|--literal-pathspecs)$/.test(words[at])) return null
  }
  // 규칙이 파일을 들여다볼 때도 -C 폴더에서 본다
  const inner = folder === undefined ? place : { ...place, places: place.places.map((from) => win32.resolve(from, folder ?? '.')) }
  const use = words[at] === undefined ? null : gitUse(words[at], args.slice(at + 1), inner)
  return use && { ...use, ...(folder === undefined ? {} : { folder }) }
}

export const GH: OptionSpec = {
  letters: 'dwfmcpivS',
  flags: list(`--draft --fill --fill-first --fill-verbose --web --comments --watch --log --log-failed --squash --merge --rebase --delete-branch --auto --admin --name-only --patch --public --private
    --internal --clone --push --generate-notes --latest --prerelease --verify-tag --exit-status --paginate --failed --compact --undo --approve --request-changes --comment --required --archived
    --clobber --skip-existing --verbose --include --slurp --yes --cleanup-tag --no-maintainer-edit --fork --source`),
  optional: list('--latest --draft'),
  texts: list(`-t -b -q -l -a -r -B -H -L -R -j -e -X --title --body --notes --json --jq --search --label --assignee --reviewer --milestone --base --head --state --limit --repo --author --template
    --add-label --remove-label --add-assignee --remove-assignee --add-reviewer --job --event --branch --workflow --commit --status --user --reason --subject --match-head-commit --target --tag --method --header --description`),
  paths: list('-F -D -T -s -O -o --body-file --notes-file --dir --input --output --field --raw-field --interval --recover --remote --pattern'),
  readsInput: list('--body-file --notes-file')
}
export const gh: ProgramRule = (args) => {
  const read = readOptions(args, GH)
  if (!read) return null
  if (read.names.length === 0) return args.some(({ text }) => text === '--version') ? { words: [] } : null
  if (!list('pr issue run repo release workflow api label search').includes(read.names[0]) || args.some(({ text }) => text === '--')) return null
  // 압축을 풀면 어떤 이름이 나올지 모른다. jq의 env는 환경 변수(토큰)를 보여 준다
  // 배포 파일은 이름을 골랐거나 저장할 이름을 적었을 때만
  const isNamed = read.given.has('-O') || read.given.has('--output')
  const patterns = [...(read.values.get('--pattern') ?? []), ...read.names.slice(2)]
  const isPicking = isNamed || (['-p', '--pattern'].some((name) => read.given.has(name)) && !patterns.some(couldPickSettings))
  if (read.names[0] === 'release' && read.names[1] === 'download' && !isPicking) return null
  if ((read.names[0] === 'run' && read.names[1] === 'download') || ['-q', '--jq'].flatMap((name) => read.values.get(name) ?? []).some((text) => /\benv\b|\$ENV/i.test(text))) return null
  // gh api /repos/… 는 GitHub의 주소다
  const names = read.names[0] === 'api' ? read.names.slice(1).filter((name) => !/^\/?[\w{][\w{}./?=&%:@+-]*$/.test(name) || /(?:^|\/)\.\.(?:\/|$)/.test(name)) : read.names
  return { words: [...read.checked, ...(read.names[1] === 'clone' ? withRepositoryNames(names) : names)] }
}
