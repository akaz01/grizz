// 한 줄짜리 명령인지 보는 규칙. 명령마다 새로 켜지는 확인 프로그램(codexHook)도 쓰므로 번역 사전 등 무거운 것을 불러오지 않는다.
const MAX_COMMAND_LENGTH = 500
// 줄바꿈 등 제어 문자가 섞이면 여러 명령이 몰래 실행될 수 있어 막는다.
// oxlint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/

/** 앞뒤 빈칸을 뗀 명령. 비었거나 너무 길거나 한 줄이 아니면 null */
export function cleanCommand(command: string): string | null {
  const trimmed = command.trim()
  return trimmed.length === 0 || trimmed.length > MAX_COMMAND_LENGTH || CONTROL_CHARS.test(trimmed) ? null : trimmed
}
