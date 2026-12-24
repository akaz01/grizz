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
  /** 바탕 (색이나 그라데이션) */
  fill?: string
  /** 색을 따로 적지 않은 글의 색 */
  color?: string
  image?: Blob
  paragraphs: { runs: SlideText[]; align: 'left' | 'center' | 'right'; bullet: boolean }[]
  table?: string[][]
  /** 글이 상자 안에서 놓이는 높이 */
  anchor?: 'start' | 'center' | 'end'
}

export interface Slide {
  /** 바탕 (색이나 그라데이션) */
  background?: string
  /** 바탕 그림 */
  backdrop?: Blob
  /** 색을 따로 적지 않은 글의 색 */
  color?: string
  items: SlideItem[]
}

export interface Deck {
  /** 가로 ÷ 세로 */
  ratio: number
  slides: Slide[]
}

const MAX_SLIDES = 300
/** svg는 뺀다: 겹겹이 불어나는 그림이 앱 화면을 멈출 수 있다 (파워포인트는 svg 옆에 png를 함께 넣는다) */
const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' }
const EMU_PER_POINT = 12_700
/** 글자 크기를 적지 않은 자리의 크기 (pt) */
const DEFAULT_SIZES: Record<string, number> = { title: 40, ctrTitle: 44, subTitle: 24, body: 24 }

/** 맞춤을 적지 않으면 가운데로 보는 자리 (첫 장의 제목들) */
const CENTERED = new Set(['ctrTitle', 'subTitle'])
/** 바탕 그림을 그리지 못할 때의 바탕: 흰 글씨도 검은 글씨도 읽힌다 */
const UNKNOWN_BACKDROP = '#8a8a8a'
/** 색 이름을 테마의 어느 색으로 볼지 (마스터가 따로 정하지 않았을 때) */
const DEFAULT_ALIAS: Record<string, string> = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' }
/** OOXML의 비율 값 (100000 = 100%) */
const RATIO = 100_000
/** OOXML의 각도 값 (60000 = 1도) */
const ANGLE = 60_000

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

interface Palette {
  theme: Record<string, string>
  alias: Record<string, string>
}

/** 색의 밝기를 바꾼다 (lumMod로 곱하고 lumOff를 더한다). 색조와 선명함은 그대로 */
export function withLuminance(hex: string, mod: number, off: number): string {
  if (mod === 1 && off === 0) return hex
  const [red, green, blue] = [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
  const [most, least] = [Math.max(red, green, blue), Math.min(red, green, blue)]
  const spread = most - least
  const light = (most + least) / 2
  const saturation = spread === 0 ? 0 : spread / (1 - Math.abs(2 * light - 1))
  const hue = spread === 0 ? 0 : most === red ? ((green - blue) / spread + 6) % 6 : most === green ? (blue - red) / spread + 2 : (red - green) / spread + 4
  const next = Math.min(1, Math.max(0, light * mod + off))
  const reach = saturation * Math.min(next, 1 - next)
  const part = (shift: number): number => {
    const at = (shift + hue * 2) % 12
    return next - reach * Math.max(-1, Math.min(at - 3, 9 - at, 1))
  }
  return [part(0), part(8), part(4)].map((value) => Math.round(value * 255).toString(16).padStart(2, '0')).join('')
}

/** 색 하나 (srgbClr · schemeClr · sysClr)와 그 안의 밝기 바꾸기 */
function colorOf(node: Element | undefined, { theme, alias }: Palette): string | undefined {
  const value = node?.getAttribute('val') ?? ''
  const base = node?.localName === 'srgbClr' ? value : node?.localName === 'schemeClr' ? theme[alias[value] ?? value] : node?.localName === 'sysClr' ? node.getAttribute('lastClr') : undefined
  if (!node || !base || !/^[0-9a-f]{6}$/i.test(base)) return undefined
  const ratio = (name: string, fallback: number): number => {
    const found = child(node, name)?.getAttribute('val')
    return found === null || found === undefined ? fallback : Number(found) / RATIO
  }
  return `#${withLuminance(base.toLowerCase(), ratio('lumMod', 1), ratio('lumOff', 0))}`
}

/** 단색 채우기(solidFill)의 색 */
const solidOf = (node: Element | undefined, palette: Palette): string | undefined => colorOf(child(node, 'solidFill')?.children[0], palette)

/** 그라데이션을 CSS로. angle은 문서의 각도 (0은 왼쪽에서 오른쪽, 90은 위에서 아래) */
export function gradientCss(stops: readonly { at: number; color: string }[], angle: number): string | undefined {
  if (stops.length < 2) return stops[0]?.color
  const ordered = stops.toSorted((left, right) => left.at - right.at)
  return `linear-gradient(${Math.round(angle + 90)}deg, ${ordered.map((stop) => `${stop.color} ${Math.round(stop.at * 100)}%`).join(', ')})`
}

/** 채우기: 단색이나 그라데이션 */
function fillOf(node: Element | undefined, palette: Palette): string | undefined {
  const gradient = child(node, 'gradFill')
  if (!gradient) return solidOf(node, palette)
  const stops = children(child(gradient, 'gsLst'), 'gs').flatMap((stop) => {
    const color = colorOf(stop.children[0], palette)
    return color ? [{ at: Number(stop.getAttribute('pos') ?? 0) / RATIO, color }] : []
  })
  return gradientCss(stops, Number(child(gradient, 'lin')?.getAttribute('ang') ?? 90 * ANGLE) / ANGLE)
}

interface Placeholder {
  type: string
  index: string | null
}

/** 같은 자리표시자를 고른다: 번호(idx)가 같은 것을 먼저, 없을 때만 종류로. 없으면 -1 */
export function pickPlaceholder(candidates: readonly Placeholder[], type: string, index: string | null): number {
  const same = index === null ? -1 : candidates.findIndex((item) => item.index === index)
  const kindOf = (name: string): string => name.replace('ctrTitle', 'title')
  return same >= 0 ? same : candidates.findIndex((item) => kindOf(item.type) === kindOf(type))
}

/** 바탕(레이아웃 → 마스터)에서 이 글상자와 같은 자리들 */
function inherited(shape: Element, parents: readonly (Document | null)[]): Element[] {
  const place = first(shape, 'ph')
  if (!place) return []
  return parents.flatMap((parent) => {
    const shapes = all(parent, 'sp').filter((item) => first(item, 'ph'))
    const found = pickPlaceholder(
      shapes.map((item) => ({ type: first(item, 'ph')?.getAttribute('type') ?? 'body', index: first(item, 'ph')?.getAttribute('idx') ?? null })),
      place.getAttribute('type') ?? 'body',
      place.getAttribute('idx')
    )
    return found >= 0 ? [shapes[found]] : []
  })
}

interface SlideContext {
  size: Size
  palette: Palette
  relations: Map<string, string>
  parents: readonly (Document | null)[]
  /** 마스터가 정한 글 모양 (제목 · 본문 · 그 밖) */
  textStyles: Element | undefined
  imageOf(path: string | undefined): Blob | undefined
}

function place(box: Box, shift: Shift, size: Size): Pick<SlideItem, 'x' | 'y' | 'width' | 'height'> {
  return {
    x: (box.x * shift.scaleX + shift.x) / size.width,
    y: (box.y * shift.scaleY + shift.y) / size.height,
    width: (box.width * shift.scaleX) / size.width,
    height: (box.height * shift.scaleY) / size.height
  }
}

function readParagraphs(body: Element | undefined, kind: string, { palette, size }: SlideContext): SlideItem['paragraphs'] {
  return children(body, 'p').map((paragraph) => {
    const properties = child(paragraph, 'pPr')
    const align = properties?.getAttribute('algn')
    const runs = [...paragraph.children]
      .filter((item) => ['r', 'fld', 'br'].includes(item.localName))
      .map((item): SlideText => {
        const run = child(item, 'rPr')
        const points = Number(run?.getAttribute('sz') ?? 0) / 100 || DEFAULT_SIZES[kind] || 18
        return { text: item.localName === 'br' ? '\n' : (child(item, 't')?.textContent ?? ''), isBold: run?.getAttribute('b') === '1', color: solidOf(run, palette), size: (points * EMU_PER_POINT) / size.height }
      })
    return { runs, align: align === 'ctr' || (!align && CENTERED.has(kind)) ? 'center' : align === 'r' ? 'right' : 'left', bullet: !!child(properties, 'buChar') || !!child(properties, 'buAutoNum') }
  })
}

/** 글 모양 묶음(lstStyle 등)의 첫 단계가 정한 글자색 */
const levelColor = (styles: Element | undefined, palette: Palette): string | undefined => solidOf(child(child(styles, 'lvl1pPr'), 'defRPr'), palette)

function readShape(shape: Element, shift: Shift, context: SlideContext): SlideItem | null {
  const { palette } = context
  const properties = child(shape, 'spPr')
  const same = inherited(shape, context.parents)
  const box = boxOf(child(properties, 'xfrm')) ?? same.map((item) => boxOf(first(child(item, 'spPr'), 'xfrm'))).find(Boolean)
  if (!box) return null
  const kind = first(child(shape, 'nvSpPr'), 'ph')?.getAttribute('type') ?? (first(child(shape, 'nvSpPr'), 'ph') ? 'body' : '')
  const anchor = child(child(shape, 'txBody'), 'bodyPr')?.getAttribute('anchor') ?? (kind === 'ctrTitle' ? 'b' : kind === 'title' || !kind ? 'ctr' : 't')
  // 도형 모양(style)이 정한 바탕과 글자색: 바탕을 그릴 때만 글자색도 따른다 (흰 글씨만 남지 않게)
  const style = child(shape, 'style')
  const fill = fillOf(properties, palette) ?? (child(properties, 'noFill') || child(style, 'fillRef')?.getAttribute('idx') === '0' ? undefined : colorOf(child(style, 'fillRef')?.children[0], palette))
  // 글자색은 가까운 데서부터: 이 글상자 → 레이아웃·마스터의 같은 자리 → 마스터의 글 모양
  const master = child(context.textStyles, kind === 'title' || kind === 'ctrTitle' ? 'titleStyle' : kind ? 'bodyStyle' : 'otherStyle')
  const color =
    [shape, ...same].map((item) => levelColor(child(child(item, 'txBody'), 'lstStyle'), palette)).find(Boolean) ??
    (fill ? colorOf(child(style, 'fontRef')?.children[0], palette) : undefined) ??
    levelColor(master, palette)
  return {
    ...place(box, shift, context.size),
    fill,
    color,
    paragraphs: readParagraphs(child(shape, 'txBody'), kind, context),
    anchor: anchor === 'ctr' ? 'center' : anchor === 'b' ? 'end' : 'start'
  }
}

/** 그림을 가리키는 관계 번호 (r:embed) */
const embedOf = (node: Element | undefined): string | undefined => [...(first(node, 'blip')?.attributes ?? [])].find((item) => item.localName === 'embed')?.value

function readPicture(picture: Element, shift: Shift, { relations, size, imageOf }: SlideContext): SlideItem | null {
  const box = boxOf(first(child(picture, 'spPr'), 'xfrm'))
  const image = imageOf(relations.get(embedOf(picture) ?? ''))
  if (!box || !image) return null
  return { ...place(box, shift, size), image, paragraphs: [] }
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

type ImageOf = SlideContext['imageOf']

/** 같은 그림은 한 번만 풀어 여러 장이 함께 쓴다. 풀지 못한 그림은 그 그림만 뺀다. */
function imageReader(zip: OfficeZip): ImageOf {
  const images = new Map<string, Blob | undefined>()
  return (path) => {
    if (!path) return undefined
    if (!images.has(path)) {
      const type = IMAGE_TYPES[path.split('.').pop()?.toLowerCase() ?? '']
      let bytes: Uint8Array | undefined
      try {
        bytes = type ? zip.bytes(path) : undefined
      } catch {
        // 너무 크거나 망가진 그림: 이 그림만 빼고 나머지는 보인다
        bytes = undefined
      }
      images.set(path, bytes && new Blob([bytes as BlobPart], { type }))
    }
    return images.get(path)
  }
}

/** 장의 바탕: 장 → 레이아웃 → 마스터 가운데 처음 적힌 것 */
function backgroundOf(pages: readonly { xml: Document | null; relations: Map<string, string> }[], palette: Palette, imageOf: ImageOf): Pick<Slide, 'background' | 'backdrop'> {
  for (const { xml, relations } of pages) {
    const background = first(xml, 'bg')
    if (!background) continue
    const properties = child(background, 'bgPr')
    if (child(properties, 'blipFill')) {
      const backdrop = imageOf(relations.get(embedOf(properties) ?? ''))
      return backdrop ? { backdrop } : { background: UNKNOWN_BACKDROP }
    }
    // bgRef: 테마의 바탕 모양을 가리키며 색만 적는다
    return { background: fillOf(properties, palette) ?? colorOf(child(background, 'bgRef')?.children[0], palette) }
  }
  return {}
}

function readSlide(zip: OfficeZip, path: string, size: Size, imageOf: ImageOf): Slide {
  const xml = zip.xml(path)
  const relations = relationsOf(zip, path)
  const layoutPath = parentOf(relations, '/slideLayouts/')
  const layoutRelations = layoutPath ? relationsOf(zip, layoutPath) : new Map<string, string>()
  const masterPath = parentOf(layoutRelations, '/slideMasters/')
  const masterRelations = masterPath ? relationsOf(zip, masterPath) : new Map<string, string>()
  const themePath = parentOf(masterRelations, '/theme/')
  const [layout, master] = [layoutPath, masterPath].map((parent) => (parent ? zip.xml(parent) : null))
  // 어두운 테마는 마스터가 글자색(tx1)과 바탕색(bg1)을 서로 바꿔 둔다
  const map = first(master, 'clrMap')
  const alias = { ...DEFAULT_ALIAS, ...Object.fromEntries([...(map?.attributes ?? [])].map((item) => [item.localName, item.value])) }
  const palette: Palette = { theme: themeColors(themePath ? zip.xml(themePath) : null), alias }
  const pages = [
    { xml, relations },
    { xml: layout, relations: layoutRelations },
    { xml: master, relations: masterRelations }
  ]
  const ink = palette.theme[alias.tx1] ?? ''
  const context: SlideContext = { size, palette, relations, parents: [layout, master], textStyles: first(master, 'txStyles'), imageOf }
  return { ...backgroundOf(pages, palette, imageOf), color: /^[0-9a-f]{6}$/i.test(ink) ? `#${ink}` : undefined, items: readTree(first(xml, 'spTree'), NO_SHIFT, context) }
}

export function readDeck(data: Uint8Array): Deck {
  const zip = openOfficeZip(data)
  const show = zip.xml('ppt/presentation.xml')
  if (!show) throw new Error('not a presentation')
  const relations = relationsOf(zip, 'ppt/presentation.xml')
  const [width, height] = numbers(first(show, 'sldSz'), ['cx', 'cy'])
  const size = { width: width || 12_192_000, height: height || 6_858_000 }
  const imageOf = imageReader(zip)
  const slides = all(show, 'sldId')
    .slice(0, MAX_SLIDES)
    .flatMap((item) => relations.get([...item.attributes].find((attribute) => attribute.localName === 'id' && attribute.prefix)?.value ?? '') ?? [])
    .map((path) => readSlide(zip, path, size, imageOf))
  return { ratio: size.width / size.height, slides }
}
