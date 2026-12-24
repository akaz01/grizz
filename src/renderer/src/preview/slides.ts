// 발표 자료(pptx)를 장마다 글과 그림의 자리로 읽는다. 원본과 똑같이 그리지는 못한다: 도형 꾸밈·그래프·애니메이션은 빠진다.
import { all, child, children, first, openOfficeZip, relationsOf, themeColors, type OfficeZip } from './officeZip'

export interface SlideText {
  text: string
  isBold: boolean
  color?: string
  /** 슬라이드 높이에 대한 글자 크기 (0~1) */
  size: number
}

export interface SlideItem {
  /** 슬라이드 크기에 대한 자리 (0~1) */
  x: number
  y: number
  width: number
  height: number
  fill?: string
  image?: Blob
  paragraphs: { runs: SlideText[]; align: 'left' | 'center' | 'right'; bullet: boolean }[]
  table?: string[][]
  /** 글이 상자 안에서 놓이는 높이 */
  anchor?: 'start' | 'center' | 'end'
}

export interface Slide {
  background?: string
  items: SlideItem[]
}

export interface Deck {
  /** 가로 ÷ 세로 */
  ratio: number
  slides: Slide[]
}

const MAX_SLIDES = 300
const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' }
const EMU_PER_POINT = 12_700
/** 글자 크기를 적지 않은 자리의 크기 (pt) */
const DEFAULT_SIZES: Record<string, number> = { title: 40, ctrTitle: 44, subTitle: 24, body: 24 }

/** 맞춤을 적지 않으면 가운데로 보는 자리 (첫 장의 제목들) */
const CENTERED = new Set(['ctrTitle', 'subTitle'])

interface Size {
  width: number
  height: number
}
interface Box extends Size {
  x: number
  y: number
}
/** 묶은 도형 안의 자리를 슬라이드 자리로 바꾸는 값 */
interface Shift {
  x: number
  y: number
  scaleX: number
  scaleY: number
}
const NO_SHIFT: Shift = { x: 0, y: 0, scaleX: 1, scaleY: 1 }

const numbers = (node: Element | undefined, names: readonly string[]): number[] => names.map((name) => Number(node?.getAttribute(name) ?? 0))

function boxOf(xfrm: Element | undefined): Box | null {
  const [offset, extent] = [child(xfrm, 'off'), child(xfrm, 'ext')]
  if (!offset || !extent) return null
  const [x, y] = numbers(offset, ['x', 'y'])
  const [width, height] = numbers(extent, ['cx', 'cy'])
  return { x, y, width, height }
}

function colorOf(node: Element | undefined, theme: Record<string, string>): string | undefined {
  const fill = child(node, 'solidFill')
  const rgb = child(fill, 'srgbClr')?.getAttribute('val')
  const named = child(fill, 'schemeClr')?.getAttribute('val')
  const alias: Record<string, string> = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' }
  const hex = rgb ?? (named ? theme[alias[named] ?? named] : undefined)
  return hex && /^[0-9a-f]{6}$/i.test(hex) ? `#${hex}` : undefined
}

/** 자리를 적지 않은 글상자는 바탕(레이아웃 → 마스터)의 같은 자리를 따른다 */
function inheritedBox(shape: Element, parents: readonly (Document | null)[]): Box | null {
  const place = first(shape, 'ph')
  if (!place) return null
  const [type, index] = [place.getAttribute('type') ?? 'body', place.getAttribute('idx')]
  for (const parent of parents) {
    const same = all(parent, 'sp').find((item) => {
      const other = first(item, 'ph')
      return other && ((index !== null && other.getAttribute('idx') === index) || (other.getAttribute('type') ?? 'body') === type.replace('ctrTitle', 'title'))
    })
    const box = same && boxOf(first(child(same, 'spPr'), 'xfrm'))
    if (box) return box
  }
  return null
}

interface SlideContext {
  zip: OfficeZip
  size: Size
  theme: Record<string, string>
  relations: Map<string, string>
  parents: readonly (Document | null)[]
}

function place(box: Box, shift: Shift, size: Size): Pick<SlideItem, 'x' | 'y' | 'width' | 'height'> {
  return {
    x: (box.x * shift.scaleX + shift.x) / size.width,
    y: (box.y * shift.scaleY + shift.y) / size.height,
    width: (box.width * shift.scaleX) / size.width,
    height: (box.height * shift.scaleY) / size.height
  }
}

function readParagraphs(body: Element | undefined, kind: string, { theme, size }: SlideContext): SlideItem['paragraphs'] {
  return children(body, 'p').map((paragraph) => {
    const properties = child(paragraph, 'pPr')
    const align = properties?.getAttribute('algn')
    const runs = [...paragraph.children]
      .filter((item) => ['r', 'fld', 'br'].includes(item.localName))
      .map((item): SlideText => {
        const run = child(item, 'rPr')
        const points = Number(run?.getAttribute('sz') ?? 0) / 100 || DEFAULT_SIZES[kind] || 18
        return { text: item.localName === 'br' ? '\n' : (child(item, 't')?.textContent ?? ''), isBold: run?.getAttribute('b') === '1', color: colorOf(run, theme), size: (points * EMU_PER_POINT) / size.height }
      })
    return { runs, align: align === 'ctr' || (!align && CENTERED.has(kind)) ? 'center' : align === 'r' ? 'right' : 'left', bullet: !!child(properties, 'buChar') || !!child(properties, 'buAutoNum') }
  })
}

function readShape(shape: Element, shift: Shift, context: SlideContext): SlideItem | null {
  const properties = child(shape, 'spPr')
  const box = boxOf(child(properties, 'xfrm')) ?? inheritedBox(shape, context.parents)
  if (!box) return null
  const kind = first(child(shape, 'nvSpPr'), 'ph')?.getAttribute('type') ?? (first(child(shape, 'nvSpPr'), 'ph') ? 'body' : '')
  const anchor = child(child(shape, 'txBody'), 'bodyPr')?.getAttribute('anchor') ?? (kind === 'ctrTitle' ? 'b' : kind === 'title' || !kind ? 'ctr' : 't')
  return {
    ...place(box, shift, context.size),
    fill: colorOf(properties, context.theme),
    paragraphs: readParagraphs(child(shape, 'txBody'), kind, context),
    anchor: anchor === 'ctr' ? 'center' : anchor === 'b' ? 'end' : 'start'
  }
}

function readPicture(picture: Element, shift: Shift, { zip, relations, size }: SlideContext): SlideItem | null {
  const box = boxOf(first(child(picture, 'spPr'), 'xfrm'))
  const link = [...(first(picture, 'blip')?.attributes ?? [])].find((item) => item.localName === 'embed')?.value
  const path = link && relations.get(link)
  const bytes = path ? zip.bytes(path) : undefined
  const type = IMAGE_TYPES[path?.split('.').pop()?.toLowerCase() ?? '']
  if (!box || !bytes || !type) return null
  return { ...place(box, shift, size), image: new Blob([bytes as BlobPart], { type }), paragraphs: [] }
}

function readTable(frame: Element, shift: Shift, { size }: SlideContext): SlideItem | null {
  const box = boxOf(child(frame, 'xfrm'))
  const table = first(frame, 'tbl')
  if (!box || !table) return null
  const rows = children(table, 'tr').map((row) => children(row, 'tc').map((cell) => all(cell, 'p').map((line) => all(line, 't').map((item) => item.textContent ?? '').join('')).join('\n')))
  return { ...place(box, shift, size), paragraphs: [], table: rows }
}

function readTree(tree: Element | undefined, shift: Shift, context: SlideContext): SlideItem[] {
  return [...(tree?.children ?? [])].flatMap((item): SlideItem[] => {
    if (item.localName === 'grpSp') {
      const xfrm = child(child(item, 'grpSpPr'), 'xfrm')
      const outer = boxOf(xfrm)
      const [startX, startY] = numbers(child(xfrm, 'chOff'), ['x', 'y'])
      const [innerWidth, innerHeight] = numbers(child(xfrm, 'chExt'), ['cx', 'cy'])
      if (!outer || !innerWidth || !innerHeight) return readTree(item, shift, context)
      const [scaleX, scaleY] = [(outer.width / innerWidth) * shift.scaleX, (outer.height / innerHeight) * shift.scaleY]
      return readTree(item, { scaleX, scaleY, x: outer.x * shift.scaleX + shift.x - startX * scaleX, y: outer.y * shift.scaleY + shift.y - startY * scaleY }, context)
    }
    const read = item.localName === 'sp' ? readShape : item.localName === 'pic' ? readPicture : item.localName === 'graphicFrame' ? readTable : null
    const found = read?.(item, shift, context)
    return found ? [found] : []
  })
}

const parentOf = (relations: Map<string, string>, folder: string): string | undefined => [...relations.values()].find((path) => path.includes(folder))

function readSlide(zip: OfficeZip, path: string, size: Size): Slide {
  const xml = zip.xml(path)
  const relations = relationsOf(zip, path)
  const layoutPath = parentOf(relations, '/slideLayouts/')
  const masterPath = layoutPath && parentOf(relationsOf(zip, layoutPath), '/slideMasters/')
  const themePath = masterPath && parentOf(relationsOf(zip, masterPath), '/theme/')
  const [layout, master] = [layoutPath, masterPath].map((parent) => (parent ? zip.xml(parent) : null))
  const theme = themeColors(themePath ? zip.xml(themePath) : null)
  const background = [xml, layout, master].map((page) => colorOf(first(page, 'bgPr'), theme)).find(Boolean)
  return { background, items: readTree(first(xml, 'spTree'), NO_SHIFT, { zip, size, theme, relations, parents: [layout, master] }) }
}

export function readDeck(data: Uint8Array): Deck {
  const zip = openOfficeZip(data)
  const show = zip.xml('ppt/presentation.xml')
  if (!show) throw new Error('not a presentation')
  const relations = relationsOf(zip, 'ppt/presentation.xml')
  const [width, height] = numbers(first(show, 'sldSz'), ['cx', 'cy'])
  const size = { width: width || 12_192_000, height: height || 6_858_000 }
  const slides = all(show, 'sldId')
    .slice(0, MAX_SLIDES)
    .flatMap((item) => relations.get([...item.attributes].find((attribute) => attribute.localName === 'id' && attribute.prefix)?.value ?? '') ?? [])
    .map((path) => readSlide(zip, path, size))
  return { ratio: size.width / size.height, slides }
}
