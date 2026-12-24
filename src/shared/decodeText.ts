/** 글 파일의 바이트를 글로. UTF-8이 아니면 UTF-16(PowerShell의 >)이나 한국어 Windows의 옛 저장 방식(cp949: 메모장·엑셀)으로 읽는다. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    // cp949로도 깨지는 글이면(글이 아닌 파일 등) UTF-8로 보인다
    const korean = new TextDecoder('euc-kr').decode(bytes)
    return korean.includes(String.fromCharCode(0xfffd)) ? new TextDecoder('utf-8').decode(bytes) : korean
  }
}
