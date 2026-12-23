// 자주 쓰는 부탁을 골라 입력칸에 넣을 때 쓰는 것들 (저장 규칙은 shared/savedRequests.ts)

/** 쓰던 글이 있으면 그 뒤에 이어 붙인다. */
export function appendRequest(current: string, request: string): string {
  return current.trim() ? `${current.trimEnd()} ${request}` : request
}

/** 목록에 보일 첫 줄과, 가려진 줄 수 */
export function titleOf(request: string): { line: string; more: number } {
  const lines = request.split('\n')
  return { line: lines[0], more: lines.length - 1 }
}

/** 고른 글을 이어 쓸 수 있게 입력칸 끝에 커서를 둔다. (글이 그려진 다음에) */
export function focusAtEnd(field: HTMLTextAreaElement | null): void {
  requestAnimationFrame(() => {
    if (!field) return
    field.focus()
    field.setSelectionRange(field.value.length, field.value.length)
    field.scrollTop = field.scrollHeight
  })
}
