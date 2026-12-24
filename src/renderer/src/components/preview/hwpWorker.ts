// 한글 문서를 그리는 일꾼 (화면이 멈추지 않게 따로 돈다. 문서를 닫으면 일꾼을 끝내 엔진이 쓴 메모리를 모두 돌려준다)
// 엔진: rhwp(MIT)를 바탕으로 다단·그림 겹침을 고친 판 (engines/rhwp). 처음 한글 문서를 열 때만 읽어 온다.
import { ENGINE_SCHEME } from '../../../../shared/previewKind'

interface HwpDocument {
  pageCount(): number
  renderPageSvg(page: number): string
}
interface Engine {
  default(options: { module_or_path: string }): Promise<unknown>
  HwpDocument: new (bytes: Uint8Array) => HwpDocument
}

export type HwpRequest = { type: 'open'; bytes: Uint8Array } | { type: 'draw'; page: number }
export type HwpAnswer = { type: 'opened'; pages: number; missing?: boolean } | { type: 'drawn'; page: number; svg: string | null }

const scope = self as unknown as { postMessage(answer: HwpAnswer): void; onmessage: ((event: MessageEvent<HwpRequest>) => void) | null; measureTextWidth?: (font: string, text: string) => number }
const canvas = new OffscreenCanvas(1, 1).getContext('2d')
let lastFont = ''
let document: HwpDocument | null = null

// 엔진이 글자 폭을 물어보는 함수
scope.measureTextWidth = (font, text) => {
  if (!canvas) return 0
  if (font !== lastFont) canvas.font = lastFont = font
  return canvas.measureText(text).width
}

async function open(bytes: Uint8Array): Promise<HwpAnswer> {
  let engine: Engine
  try {
    engine = (await import(/* @vite-ignore */ `${ENGINE_SCHEME}://hwp/rhwp.js`)) as Engine
    await engine.default({ module_or_path: `${ENGINE_SCHEME}://hwp/rhwp_bg.wasm` })
  } catch {
    return { type: 'opened', pages: 0, missing: true }
  }
  try {
    document = new engine.HwpDocument(bytes)
    return { type: 'opened', pages: document.pageCount() }
  } catch {
    return { type: 'opened', pages: 0 }
  }
}

function draw(page: number): string | null {
  try {
    return document?.renderPageSvg(page) ?? null
  } catch {
    return null
  }
}

scope.onmessage = ({ data }) => {
  if (data.type === 'open') void open(data.bytes).then((answer) => scope.postMessage(answer))
  else scope.postMessage({ type: 'drawn', page: data.page, svg: draw(data.page) })
}
