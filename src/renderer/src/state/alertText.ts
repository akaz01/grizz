// Windows 알림의 글: 무슨 일인지 제목에, 내용 한 줄을 본문에. (화면과 무관한 계산)
import type { ApprovalPrompt, RunTaskSummary } from '../../../shared/ipc'
import { AGENT_LABEL } from '../../../shared/settings'
import { t } from '../../../shared/i18n'
import { parseBlocks, parseInline, type ChatBlock } from './chatMarkdown'
import { permissionText } from './permissionText'

export interface Alert {
  title: string
  body: string
}

/** Windows 알림에서 두세 줄로 보이는 길이 */
const MAX_BODY = 140

function cut(text: string): string {
  return text.length > MAX_BODY ? `${text.slice(0, MAX_BODY - 1).trimEnd()}…` : text
}

/** AI가 쓴 글에서 알림에 쓸 한 줄: 첫 문단(없으면 목록이나 제목의 첫 줄)을 꾸밈 기호 없이. 없으면 null */
export function plainLine(text: string | null): string | null {
  if (!text) return null
  const blocks = parseBlocks(text)
  const firstOf = <Kind extends ChatBlock['kind']>(kind: Kind) =>
    blocks.find((block): block is Extract<ChatBlock, { kind: Kind }> => block.kind === kind)
  const found = firstOf('text')?.text ?? firstOf('list')?.items[0]?.text ?? firstOf('heading')?.text ?? ''
  const line = parseInline(found)
    .map((part) => part.text)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
  return line ? cut(line) : null
}

/** 끝났을 때: "배송비 계산 고치기 · 끝났어요" */
export function finishedAlert(name: string, projectName: string, summary: string | null): Alert {
  return {
    title: t('{0} · 끝났어요', name),
    body: plainLine(summary) ?? t('{0}에서 하던 일이에요. 눌러서 확인해 주세요.', projectName)
  }
}

/** 오류로 멈췄을 때 */
export function stoppedAlert(name: string, projectName: string, reason: string | null): Alert {
  return {
    title: t('{0} · 멈췄어요', name),
    body: plainLine(reason) ?? t('{0}에서 하던 일이에요. 눌러서 확인해 주세요.', projectName)
  }
}

type AlertTask = Pick<RunTaskSummary, 'title' | 'status'>

const isUnfinished = ({ status }: AlertTask): boolean => status === 'failed' || status === 'stopped'

function taskLabel({ title, status }: AlertTask): string {
  if (status === 'failed') return t('{0} (실패)', title)
  return status === 'stopped' ? t('{0} (멈춤)', title) : title
}

/** Orchestrator가 맡긴 일이 모두 끝났을 때 한 번 */
export function runAlert(projectName: string, tasks: readonly AlertTask[]): Alert {
  const unfinished = tasks.filter(isUnfinished).length
  return {
    title:
      unfinished > 0
        ? t('{0} · 맡긴 일 {1}개 중 {2}개를 끝내지 못했어요', projectName, tasks.length, unfinished)
        : t('{0} · 맡긴 일 {1}개가 모두 끝났어요', projectName, tasks.length),
    body: cut(tasks.map(taskLabel).join(' · '))
  }
}

/** 묻는 말 뒤에 무엇인지(명령·작업 이름)를 붙인다. */
const ask = (question: string, what: string): string => cut(`${question}  ${what.replace(/\s+/g, ' ').trim()}`)

const askCommand = (command: string): string => ask(permissionText('Bash', command).question, command)

/** 도구 하나를 써도 되는지: "이 명령을 실행해도 될까요?  npm test" */
export function permissionQuestion(toolName: string, summary: string): string {
  const { question, showsSummary } = permissionText(toolName, summary)
  return showsSummary && summary ? ask(question, summary) : cut(question)
}

function promptQuestion(prompt: ApprovalPrompt): string {
  switch (prompt.kind) {
    case 'relay':
      return t('{0}가 사용량 한도에 걸렸어요. {1}가 이어서 할까요?', AGENT_LABEL[prompt.from], AGENT_LABEL[prompt.to])
    case 'command':
      return askCommand(prompt.command)
    case 'limit':
      return t('동시에 일하는 AI를 {0}명까지 늘릴까요? (지금 {1}명)', prompt.max, prompt.current)
    case 'worker':
      return ask(
        prompt.tabTitle ? t('열어 둔 ‘{0}’ 탭에 이 일을 맡길까요?', prompt.tabTitle) : t('{0}에게 이 일을 맡길까요?', AGENT_LABEL[prompt.agent]),
        prompt.taskTitle
      )
  }
}

/** 화면 아래 확인 줄이 떴을 때 */
export function promptAlert(prompt: ApprovalPrompt): Alert {
  return { title: t('{0} · 결정이 필요해요', prompt.projectName), body: promptQuestion(prompt) }
}

/** AI가 허락을 기다릴 때. question: 무엇을 묻는지 (모르면 null) */
export function approvalAlert(name: string, question: string | null): Alert {
  return { title: t('{0} · 허락이 필요해요', name), body: question ?? t('눌러서 무엇을 묻는지 확인해 주세요.') }
}

const CHOICE = /^\s*(?:[❯›>]\s*)?\d\.\s/
// 테두리(│)는 글이 아니다
const inner = (line: string): string => line.replace(/^\s*[│|]?/, '').replace(/│\s*$/, '').trim()

/** start 뒤에서 처음 나오는 글 줄. 고르는 줄("1. Yes")이 먼저 나오면 없음 */
function nextText(lines: readonly string[], start: number): string | null {
  const found = lines.slice(start + 1).find((line) => inner(line) !== '')
  return found === undefined || CHOICE.test(found) ? null : inner(found)
}

/** 터미널 화면의 허락 질문을 쉬운 말로. 무엇을 묻는지 확실하지 않으면 null (지어내지 않는다) */
export function readApprovalQuestion(lines: readonly string[]): string | null {
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = inner(lines[index])
    const edit = /^Do you want to make this edit to (.+?)\?/i.exec(line)
    if (edit) return cut(permissionText('Edit', edit[1]).question)
    const create = /^Do you want to (?:create|overwrite) (.+?)\?/i.exec(line)
    if (create) return cut(permissionText('Write', create[1]).question)
    if (/Yes, I trust this folder/i.test(line)) return t('이 폴더를 믿고 열까요?')
    // Codex: "Would you like to run the following command?" 아래의 "$ 명령" · agy: "Run this command?" · Claude: "Bash command" 제목 아래
    if (/^(Would you like to run the following command\?|Run this command\?|(Bash|PowerShell) command$)/i.test(line)) {
      const command = nextText(lines, index)?.replace(/^\$\s+/, '')
      return command ? askCommand(command) : null
    }
  }
  return null
}
