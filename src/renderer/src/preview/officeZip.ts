// 엑셀·발표 자료(xlsx·pptx)는 여러 XML을 묶은 압축 파일이다. 필요한 것만 풀어 읽는다.
import { strFromU8, unzipSync } from 'fflate'

/** XML 하나를 푼 크기의 한도 (화면에서 해석하므로, 작은 파일이 크게 풀려 멈추게 하지 못하게) */
const MAX_XML = 30 * 1024 * 1024
/** 그림까지 모두 푼 크기의 한도 */
const MAX_TOTAL = 200 * 1024 * 1024

export interface OfficeZip {
  xml(path: string): Document | null
  bytes(path: string): Uint8Array | undefined
}

/** 필요한 파일만 그때그때 푼다. 같은 파일은 한 번만 푼다. */
export function openOfficeZip(data: Uint8Array): OfficeZip {
  const sizes = new Map<string, number>()
  unzipSync(data, {
    filter: (file) => {
      sizes.set(file.name, file.originalSize)
      return false
    }
  })
  const documents = new Map<string, Document | null>()
  let total = 0
  const bytes = (path: string, limit = MAX_TOTAL): Uint8Array | undefined => {
    const size = sizes.get(path)
    if (size === undefined) return undefined
    total += size
    if (size > limit || total > MAX_TOTAL) throw new Error('too large')
    return unzipSync(data, { filter: (file) => file.name === path })[path]
  }
  return {
    bytes: (path) => bytes(path),
    xml(path) {
      if (!documents.has(path)) {
        const found = bytes(path, MAX_XML)
        documents.set(path, found ? new DOMParser().parseFromString(strFromU8(found), 'application/xml') : null)
      }
      return documents.get(path) ?? null
    }
  }
}

/** 다른 부품이 통째로 푸는 문서(docx)를 넘기기 전에, 풀어도 되는 크기인지 본다. */
export function checkZipSize(data: Uint8Array): void {
  let total = 0
  unzipSync(data, {
    filter: (file) => {
      total += file.originalSize
      if (total > MAX_TOTAL || (/\.(xml|rels)$/i.test(file.name) && file.originalSize > MAX_XML)) throw new Error('too large')
      return false
    }
  })
}

/** 이름이 같은 자손들 (이름 공간의 앞글자는 파일마다 달라 보지 않는다) */
export const all = (node: Document | Element | null | undefined, name: string): Element[] => (node ? [...node.getElementsByTagNameNS('*', name)] : [])
export const first = (node: Document | Element | null | undefined, name: string): Element | undefined => node?.getElementsByTagNameNS('*', name)[0]
export const child = (node: Element | null | undefined, name: string): Element | undefined => [...(node?.children ?? [])].find((item) => item.localName === name)
export const children = (node: Element | null | undefined, name: string): Element[] => [...(node?.children ?? [])].filter((item) => item.localName === name)

/** 'xl/worksheets/sheet1.xml' 이 가리키는 다른 파일들: 관계 번호 → 묶음 안의 경로 */
export function relationsOf(zip: OfficeZip, path: string): Map<string, string> {
  const slash = path.lastIndexOf('/')
  const folder = path.slice(0, slash)
  const rels = zip.xml(`${folder}/_rels/${path.slice(slash + 1)}.rels`)
  return new Map(
    all(rels, 'Relationship').map((item) => {
      const target = item.getAttribute('Target') ?? ''
      const parts: string[] = target.startsWith('/') ? [] : folder.split('/')
      for (const part of target.split('/')) {
        if (part === '..') parts.pop()
        else if (part && part !== '.') parts.push(part)
      }
      return [item.getAttribute('Id') ?? '', parts.join('/')]
    })
  )
}

/** 테마 색을 밝게(+)·어둡게(-). 엑셀의 tint 규칙 */
export function tinted(hex: string, tint: number): string {
  const parts = [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
  const next = parts.map((value) => Math.round(tint < 0 ? value * (1 + tint) : value + (255 - value) * tint))
  return next.map((value) => Math.min(255, Math.max(0, value)).toString(16).padStart(2, '0')).join('')
}

/** 테마의 색 열두 개 (dk1 lt1 dk2 lt2 accent1~6 hlink folHlink) */
export function themeColors(theme: Document | null): Record<string, string> {
  const scheme = first(theme, 'clrScheme')
  return Object.fromEntries(
    [...(scheme?.children ?? [])].map((item) => {
      const color = item.children[0]
      return [item.localName, (color?.getAttribute('lastClr') ?? color?.getAttribute('val') ?? '000000').toLowerCase()]
    })
  )
}
