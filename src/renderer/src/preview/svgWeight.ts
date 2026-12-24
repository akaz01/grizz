// svg가 그릴 때 몇 조각으로 불어나는지 미리 센다. (작은 파일도 겹겹이 되풀이하면 앱 화면과 터미널까지 멈추게 할 수 있다)

/** 화면에 그대로 그려도 되는 svg의 조각 수 (이만큼이면 1초쯤 걸린다) */
export const MAX_SVG_WEIGHT = 50_000

/** svg 파일을 화면(브라우저)이 읽는 것과 똑같이 읽는다. 읽을 수 없으면 null. (읽기만 하고 그리지 않는다) */
export function readSvg(bytes: Uint8Array): Element | null {
  try {
    const start = new TextDecoder('latin1').decode(bytes.subarray(0, 300))
    const declared = /^<\?xml[^>]*?encoding\s*=\s*["']([\w.:-]+)/.exec(start)?.[1]
    const bom = start.startsWith('\u00ff\u00fe') ? 'utf-16le' : start.startsWith('\u00fe\u00ff') ? 'utf-16be' : start.startsWith('\u00ef\u00bb\u00bf') ? 'utf-8' : null
    const text = new TextDecoder(bom ?? declared ?? 'utf-8', { fatal: true }).decode(bytes)
    // 밖에서 모양을 더 불러오는 것은 셀 수 없다
    if (text.includes('<?xml-stylesheet')) return null
    const parsed = new DOMParser().parseFromString(text, 'image/svg+xml')
    return parsed.documentElement.localName === 'svg' && !parsed.querySelector('parsererror') ? parsed.documentElement : null
  } catch {
    return null
  }
}

/** svg의 한 조각 (화면의 Element가 그대로 맞는다) */
export interface SvgNode {
  localName: string
  attributes: Iterable<{ localName: string; value: string }>
  children: Iterable<SvgNode>
  parentElement: SvgNode | null
  textContent: string | null
}

/** 안의 다른 그림·모양을 또 불러오는 주소: 그 속까지는 세지 못한다 */
const NESTED_DATA = /data:(?:image\/svg|text\/|application\/(?:xhtml|xml))/i
const CSS_URL = /url\(\s*(?:"([^"]*)|'([^']*)|([^)]*))/gi
/** 그 요소에 한 번만 붙는 것. 나머지(fill, marker 등)는 안에 든 것이 모두 물려받는다 */
const ONCE = new Set(['clip-path', 'mask', 'filter'])
const readCss = (text: string): string => !text.includes('\\') ? text : text.replace(/\\(?:([0-9a-f]{1,6})\s?|\r?\n|(.))/gi, (_, code: string | undefined, char: string | undefined) => (code ? String.fromCodePoint(Math.min(parseInt(code, 16), 0x10ffff)) : (char ?? '')))
const hasNestedData = (text: string): boolean => text.includes(':') && NESTED_DATA.test(text.replace(/[\t\r\n]/g, ''))
const addTo = <T>(map: Map<string, T[]>, key: string, value: T): void => {
  const known = map.get(key)
  if (known) known.push(value)
  else map.set(key, [value])
}

/**
 * svg 하나가 화면에 그리는 조각 수. use·pattern·mask 등을 겹쳐 쓰면 작은 파일도 몇억 조각으로 불어나 앱이 멈춘다.
 * 넉넉하게 세고, 셀 수 없으면(서로를 가리키거나, 모양을 복잡하게 주거나, 너무 깊으면) Infinity.
 */
export function svgWeight(root: SvgNode): number {
  try {
    return new SvgCounter(root).weigh(root)
  } catch {
    return Infinity
  }
}

class SvgCounter {
  private readonly byId = new Map<string, SvgNode[]>()
  /** class 이름마다 <style>에서 준 모양 */
  private readonly styles = new Map<string, string[]>()
  private readonly weights = new Map<SvgNode, number | 'counting'>()
  private readonly paints = new Map<SvgNode, number | 'counting'>()
  /** 가장 긴 선에 있을 수 있는 꼭짓점 수 (marker-mid는 꼭짓점마다 그린다) */
  private vertices = 1

  constructor(root: SvgNode) {
    const css: string[] = []
    const visit = (node: SvgNode): void => {
      if (node.localName === 'style') css.push(node.textContent ?? '')
      for (const { localName, value } of node.attributes) {
        if (localName === 'id') addTo(this.byId, value, node)
        if (localName === 'd' || localName === 'points') this.vertices = Math.max(this.vertices, value.length / 2)
        if (hasNestedData(value) || hasNestedData(readCss(value))) throw new Error('nested')
      }
      for (const child of node.children) visit(child)
    }
    visit(root)
    for (const text of css) this.readStyle(text)
  }

  private readStyle(source: string): void {
    const text = source.replace(/\/\*[\s\S]*?\*\//g, '')
    if (hasNestedData(readCss(text))) throw new Error('nested')
    // .이름{...} 꼴만 어디에 붙는지 안다. 나머지가 무거운 것을 가리키면 세지 않는다
    const rest = text.replace(/([^{}]*)\{([^{}]*)\}/g, (all, selector: string, body: string) => {
      const names = selector.split(',').map((name) => /^\s*\.([\w-]+)\s*$/.exec(name)?.[1])
      if (!names.every((name) => name !== undefined)) return all
      for (const name of names) addTo(this.styles, name, body)
      return ''
    })
    if (this.inCss(rest).length > 0) throw new Error('style')
  }

  /** 주소 끝의 #이름이 가리키는 것. (그러데이션은 색만 정하므로 뺀다) */
  private find(link: string): SvgNode[] {
    if (!link.includes('#')) return []
    const name = link.slice(link.indexOf('#') + 1).trim()
    let decoded = name
    try {
      decoded = decodeURIComponent(name)
    } catch {
      // 주소로 읽을 수 없으면 쓴 그대로만 찾는다
    }
    return [...new Set([name, decoded])].flatMap((id) => this.byId.get(id) ?? []).filter((node) => !node.localName.endsWith('Gradient'))
  }

  private inCss(text: string): SvgNode[] {
    return [...new Set([text, readCss(text)])].flatMap((css) => [...css.matchAll(CSS_URL)]).flatMap((match) => this.find(match[1] ?? match[2] ?? match[3] ?? ''))
  }

  /** 요소에 준 모양들: [이름, 값] */
  private looksOf(node: SvgNode): [string, string][] {
    const looks: [string, string][] = []
    const css: string[] = []
    for (const { localName, value } of node.attributes) {
      if (localName === 'style') css.push(value)
      else if (localName === 'class') css.push(...value.split(/\s+/).flatMap((name) => this.styles.get(name) ?? []))
      else if (localName !== 'href' && /[(\\]/.test(value)) looks.push([localName, value])
    }
    for (const part of css.flatMap((text) => text.split(';'))) looks.push([part.slice(0, part.indexOf(':')).trim().toLowerCase(), part])
    return looks
  }

  private sum(nodes: readonly SvgNode[]): number {
    // 가리키는 것은 그것을 감싼 묶음의 모양까지 물려받는다
    return nodes.reduce((total, node) => {
      let weight = this.weigh(node)
      for (let outer = node.parentElement; outer; outer = outer.parentElement) weight *= this.paintOf(outer)
      return total + weight
    }, 0)
  }

  /** 안에 든 것 하나하나에 몇 배로 붙는지 (fill="url(#무늬)" 등) */
  private paintOf(node: SvgNode): number {
    return this.once(this.paints, node, () =>
      this.looksOf(node).reduce((times, [name, value]) => {
        if (ONCE.has(name)) return times
        return times + this.sum(this.inCss(value)) * (name === 'marker' || name === 'marker-mid' || name.startsWith('--') ? this.vertices : 1)
      }, 1)
    )
  }

  weigh(node: SvgNode): number {
    return this.once(this.weights, node, () => {
      let own = 1
      let once = 0
      const isMotion = /^(?:set|animate)/.test(node.localName)
      for (const { localName, value } of node.attributes) {
        if (localName !== 'href') {
          // 움직이면서 다른 것을 가리키게 바꾸는 것은 세지 못한다
          if (isMotion && value.split(';').some((part) => this.find(part.replace(/["')\s]+$/, '')).length > 0)) throw new Error('motion')
        } else if (!isMotion && node.localName !== 'a') own += this.sum(this.find(value))
      }
      for (const [name, value] of this.looksOf(node)) if (ONCE.has(name)) once += this.sum(this.inCss(value))
      for (const child of node.children) own += this.weigh(child)
      return own * this.paintOf(node) + once
    })
  }

  private once(memory: Map<SvgNode, number | 'counting'>, node: SvgNode, count: () => number): number {
    const known = memory.get(node)
    if (known === 'counting') throw new Error('loop')
    if (known !== undefined) return known
    memory.set(node, 'counting')
    const value = count()
    memory.set(node, value)
    return value
  }
}
