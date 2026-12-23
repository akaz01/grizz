// 입력칸에 그림을 붙여넣으면(Ctrl+V) 파일로 저장하고, AI가 읽을 "@경로"를 쓰던 글 뒤에 붙인다.
import { mentionOf } from './fileViewModel'
import { useWorkspace } from './workspaceStore'
import { t } from '../../../shared/i18n'

export interface PasteTarget {
  /** 그림을 저장할 프로젝트 (PowerShell처럼 프로젝트와 상관없는 탭이면 없음) */
  projectId: string | undefined
  /** 글이 갈 탭의 종류 (경로를 어떻게 적을지 정한다) */
  kind: string | undefined
  /** 탭이 프로젝트 폴더가 아닌 다른 폴더에서 일하면 true (전체 경로로 적어야 찾는다) */
  isElsewhere?: boolean
}

function showNotice(notice: string): null {
  useWorkspace.setState({ notice })
  return null
}

/** 그림을 저장하고 입력칸에 넣을 "@경로"를 돌려준다. 못 했으면 까닭을 알리고 null */
export async function mentionPastedImage(image: File, target: PasteTarget): Promise<string | null> {
  const project = useWorkspace.getState().workspace?.projects.find((candidate) => candidate.id === target.projectId)
  if (!project) return showNotice(t('그림은 프로젝트의 탭에서 붙여넣을 수 있어요.'))
  try {
    const saved = await window.multiterm.files.savePastedImage(project.id, new Uint8Array(await image.arrayBuffer()))
    if (!saved.ok) return showNotice(saved.error)
    const path = target.isElsewhere ? `${project.path.replace(/\\/g, '/')}/${saved.data}` : saved.data
    return mentionOf(path, target.kind) ?? showNotice(t('이 탭에는 그림 경로를 넣을 수 없어요.'))
  } catch {
    return showNotice(t('그림을 저장하지 못했어요. 다시 붙여넣어 주세요.'))
  }
}
