// 엑셀·발표 자료(xlsx·pptx)는 여러 XML을 묶은 압축 파일이다. 필요한 것만 풀어 읽는다.
import { strFromU8, unzipSync, zipSync } from 'fflate'

/** XML 하나를 푼 크기의 한도 (화면에서 해석하므로, 작은 파일이 크게 풀려 멈추게 하지 못하게) */
const MAX_XML = 30 * 1024 * 1024
/** 그림까지 모두 푼 크기의 한도 */
const MAX_TOTAL = 200 * 1024 * 1024
/** 다시 묶을 때 한 번에 푸는 크기 (사이사이 화면이 숨을 쉬게) */
const REPACK_STEP = 8 * 1024 * 1024

/** 풀면 한도를 넘는 파일. 망가진 파일과 달리 "너무 크다"고 따로 알린다. */
export class TooLargeError extends Error {
  constructor() {
    super('too large')
  }
}
export const isTooLarge = (error: unknown): boolean => error instanceof TooLargeError

export interface OfficeZip {
  xml(path: string): Document | null
  /** XML을 해석하기 전의 글 (긴 시트는 앞부분만 잘라 해석한다) */
  text(path: string): string | undefined
  bytes(path: string): Uint8Array | undefined
}

export const parseXml = (text: string): Document => new DOMParser().parseFromString(text, 'application/xml')
/** 중간에 잘렸거나 틀린 XML: 브라우저는 읽은 데까지만 돌려주고 오류 표시를 끼워 둔다 */
export const isBrokenXml = (xml: Document | null): boolean => !!xml && xml.getElementsByTagName('parsererror').length > 0

/** 필요한 파일만 그때그때 푼다. 같은 파일은 한 번만 풀고, 크기도 한 번만 센다. */
export function openOfficeZip(data: Uint8Array): OfficeZip {
  const sizes = new Map<string, number>()
  unzipSync(data, {
    filter: (file) => {
      sizes.set(file.name, file.originalSize)
      return false
    }
  })
  const documents = new Map<string, Document | null>()
  const kept = new Map<string, Uint8Array>()
  let total = 0
  // 적힌 크기가 거짓이어도 fflate는 적힌 만큼만 푼다
  const extract = (path: string, limit: number): Uint8Array | undefined => {
    const size = sizes.get(path)
    if (size === undefined) return undefined
    if (size > limit || total + size > MAX_TOTAL) throw new TooLargeError()
    total += size
    return unzipSync(data, { filter: (file) => file.name === path })[path]
  }
  const text = (path: string): string | undefined => {
    const found = extract(path, MAX_XML)
    return found && strFromU8(found)
  }
  return {
    text,
    bytes(path) {
      const found = kept.get(path) ?? extract(path, MAX_TOTAL)
      if (found) kept.set(path, found)
      return found
    },
    xml(path) {
      if (!documents.has(path)) {
        const found = text(path)
        documents.set(path, found === undefined ? null : parseXml(found))
      }
      return documents.get(path) ?? null
    }
  }
}

/**
 * 다른 부품이 통째로 푸는 문서(docx): 적힌 크기를 믿고 넘기면 작은 파일이 메모리를 가득 채울 수 있다.
 * 한도 안에서 여기서 풀어 다시 묶은 것을 넘긴다. (적힌 크기보다 크게 풀리는 파일은 적힌 데서 잘린다)
 */
export async function repackZip(data: Uint8Array, signal?: AbortSignal): Promise<Uint8Array> {
  const steps: Set<string>[] = [new Set()]
  let total = 0
  let weight = 0
  unzipSync(data, {
    filter: (file) => {
      total += file.originalSize
      if (total > MAX_TOTAL || (/\.(xml|rels)$/i.test(file.name) && file.originalSize > MAX_XML)) throw new TooLargeError()
      if (weight > 0 && weight + file.originalSize > REPACK_STEP) {
        steps.push(new Set())
        weight = 0
      }
      steps[steps.length - 1].add(file.name)
      weight += file.originalSize
      return false
    }
  })
  const files: Record<string, Uint8Array> = {}
  for (const names of steps) {
    Object.assign(files, unzipSync(data, { filter: (file) => names.has(file.name) }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (signal?.aborted) throw new Error('aborted')
  }
  return zipSync(files, { level: 0 })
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
