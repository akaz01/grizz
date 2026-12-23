// 터미널에 나온 파일 이름을 눌렀을 때: 전문가형은 "바뀐 줄 보기", 기본형은 탐색기에서 그 파일을 골라 보여 준다. (실행하지 않는다)
import type { FileLinks } from '../terminal/terminalLinks'
import { toProjectRelative } from './fileViewModel'
import { useSettings } from './settingsStore'
import { useUi } from './uiStore'
import { useWorkspace } from './workspaceStore'

/** 이 탭의 프로젝트. 별도 작업 폴더에서 도는 일꾼 탭은 같은 이름이라도 다른 파일이므로 뺀다. */
function projectOf(tabId: string): { id: string; path: string } | null {
  const workspace = useWorkspace.getState().workspace
  const tab = workspace?.tabs.find((candidate) => candidate.id === tabId)
  if (!tab || tab.workdir) return null
  return workspace?.projects.find((project) => project.id === tab.projectId) ?? null
}

export const projectFileLinks: FileLinks = {
  async find(tabId, written) {
    const project = projectOf(tabId)
    if (!project) return new Map()
    const relatives = new Map<string, string>()
    for (const text of written) {
      const relative = toProjectRelative(project.path, text)
      if (relative) relatives.set(text, relative)
    }
    if (relatives.size === 0) return relatives
    const existing = new Set(await window.multiterm.files.existing(project.id, [...new Set(relatives.values())]))
    return new Map([...relatives].filter(([, relative]) => existing.has(relative)))
  },
  open(tabId, path) {
    const project = projectOf(tabId)
    if (!project) return
    if (useSettings.getState().settings.expertMode) useUi.getState().openFileView(project.id, path)
    else window.multiterm.files.reveal(project.id, path)
  }
}
