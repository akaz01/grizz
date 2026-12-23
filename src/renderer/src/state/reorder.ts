// 끌어서 순서 바꾸기 (왼쪽 목록과 위쪽 탭이 함께 쓴다)

/** 무엇을 끄는지 표시하는 종류 (탭을 프로젝트 위에 놓는 등의 실수를 막는다) */
export const DRAG_PROJECT = 'application/x-multiterm-project'
/** 탭은 같은 프로젝트 안에서만 옮긴다. (브라우저가 종류를 소문자로 바꾸므로 여기서 맞춘다) */
export const dragTabType = (projectId: string): string => `application/x-multiterm-tab-${projectId}`.toLowerCase()

/** dragged를 target 자리로 옮긴 새 목록. 둘 중 하나라도 목록에 없으면 null */
export function moveBefore(ids: string[], dragged: string, target: string): string[] | null {
  if (dragged === target || !ids.includes(dragged) || !ids.includes(target)) return null
  const rest = ids.filter((id) => id !== dragged)
  rest.splice(rest.indexOf(target), 0, dragged)
  return rest
}
