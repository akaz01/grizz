// 대화 사이에 AI가 한 일(파일 읽기·명령 실행 …): 하나면 한 줄, 잇달아 여럿이면 "한 일 N개" 한 줄로 접는다.
import { memo } from 'react'
import type { ToolGroup, ToolItem } from '../state/chatEntries'
import { inProject } from '../state/permissionText'
import { activeProjectOf, useWorkspace } from '../state/workspaceStore'
import { t, type TextKey } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/** 도구 이름을 쉬운 말로 */
const TOOL_LABEL: Record<string, TextKey> = {
  PowerShell: '명령 실행',
  Bash: '명령 실행',
  Write: '파일 만들기',
  Edit: '파일 고치기',
  MultiEdit: '파일 고치기',
  NotebookEdit: '노트 고치기',
  Read: '파일 읽기',
  Glob: '파일 찾기',
  Grep: '내용 찾기',
  WebFetch: '웹 읽기',
  WebSearch: '웹 검색',
  Task: '하위 작업',
  Agent: '하위 작업',
  TodoWrite: '할 일 정리'
}

export const toolLabel = (name: string): string => (Object.hasOwn(TOOL_LABEL, name) ? t(TOOL_LABEL[name]) : name)

export const ToolLine = memo(function ToolLine({ item }: { item: ToolItem }) {
  useLanguage()
  const projectPath = useWorkspace((state) => activeProjectOf(state.workspace)?.path)
  return (
    <details className={`chat-tool${item.result?.isError ? ' chat-tool--error' : ''}`}>
      <summary>
        <span className="chat-tool__name">{toolLabel(item.name)}</span>
        <span className="chat-tool__summary">{projectPath ? inProject(item.summary, projectPath) : item.summary}</span>
        {item.isAccepted && <span className="chat-tool__accepted">✓ {t('자동으로 수락')}</span>}
        {!item.result && <span className="chat-tool__wait">…</span>}
      </summary>
      {item.result?.preview && <pre className="chat-tool__result">{item.result.preview}</pre>}
    </details>
  )
})

/** 묶음은 그릴 때마다 새로 만들어지므로, 안의 일이 그대로면 다시 그리지 않는다. */
const isSameGroup = (before: { group: ToolGroup }, after: { group: ToolGroup }): boolean =>
  before.group.tools.length === after.group.tools.length && before.group.tools.every((tool, index) => tool === after.group.tools[index])

export const ToolGroupLine = memo(function ToolGroupLine({ group: { tools } }: { group: ToolGroup }) {
  useLanguage()
  const last = tools[tools.length - 1]
  const failed = tools.filter((tool) => tool.result?.isError).length
  return (
    <details className="chat-did">
      <summary>
        {t('한 일 {0}개', tools.length)}
        {!last.result && <> · {toolLabel(last.name)} …</>}
        {failed > 0 && <span className="chat-did__failed"> · {t('실패 {0}개', failed)}</span>}
      </summary>
      <div className="chat-did__list">
        {tools.map((tool) => (
          <ToolLine key={tool.id} item={tool} />
        ))}
      </div>
    </details>
  )
}, isSameGroup)
