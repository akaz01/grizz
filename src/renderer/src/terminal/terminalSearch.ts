// 터미널 화면에서 글자 찾기. 찾기를 여는 동안에만 xterm의 찾기 부품을 붙인다. (닫혀 있으면 출력이 느려질 일이 없다)
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search'
import type { IDisposable, Terminal } from '@xterm/xterm'
import { t } from '../../../shared/i18n'
import type { Theme } from '../../../shared/theme'
import { getTheme } from '../state/theme'

/** 한 번에 칠하는 개수. 5,000줄이 찬 화면에서 재 보니 2,000개는 0.02초 안쪽이고 5,000개부터 멈칫한다. */
export const MAX_MATCHES = 2000

const OPTIONS: Record<Theme, ISearchOptions> = {
  dark: {
    decorations: {
      matchBackground: '#4a3f1e',
      matchOverviewRuler: '#4a3f1e',
      activeMatchBackground: '#a67c1a',
      activeMatchBorder: '#f0c674',
      activeMatchColorOverviewRuler: '#f0c674'
    }
  },
  light: {
    decorations: {
      matchBackground: '#ffedb8',
      matchOverviewRuler: '#e8cf94',
      activeMatchBackground: '#ffc857',
      activeMatchBorder: '#8a5a00',
      activeMatchColorOverviewRuler: '#8a5a00'
    }
  }
}

export interface FindResult {
  /** 지금 보는 것이 위에서 몇 번째인지 (0부터). 없거나 모르면 -1 */
  index: number
  count: number
}

export const NOTHING_FOUND: FindResult = { index: -1, count: 0 }

/** 찾기 줄에 보일 개수: "3/5", "없음" */
export function findLabel(query: string, { index, count }: FindResult): string {
  if (query === '') return ''
  if (count === 0) return t('없음')
  const total = count >= MAX_MATCHES ? `${MAX_MATCHES}+` : String(count)
  return index < 0 ? total : `${index + 1}/${total}`
}

export class TerminalSearch {
  private addon: SearchAddon | null = null
  private readonly selectionWatch: IDisposable
  private isMatchSelected = false

  constructor(
    private readonly term: Terminal,
    private readonly onResult: (result: FindResult) => void,
    /** 터미널이 아직 있는지 (찾는 중에 탭이 닫힐 수 있다) */
    private readonly isAlive: () => boolean
  ) {
    this.selectionWatch = term.onSelectionChange(() => {
      this.isMatchSelected = false
    })
    term.element?.addEventListener('mousedown', this.releaseForMouse, { capture: true })
  }

  /** 지금 골라진 글이 사람이 아니라 찾기가 고른 것인지 (Ctrl+C가 복사가 되지 않고 멈추기로 가게) */
  get ownsSelection(): boolean {
    return this.isMatchSelected
  }

  /** 새로 찾는다: 가장 최근(맨 아래) 것부터 */
  find(query: string): void {
    if (!this.isAlive()) return
    if (this.isMatchSelected) this.term.clearSelection()
    if (query === '') {
      this.release()
      this.onResult(NOTHING_FOUND)
      return
    }
    this.term.clearSelection()
    this.search(query, 'older')
  }

  /** 다음 것으로: older 위로, newer 아래로 */
  move(query: string, direction: 'older' | 'newer'): void {
    if (this.isAlive() && query !== '') this.search(query, direction)
  }

  /** 칠한 것만 뗀다. (테마가 바뀌었을 때: 다음에 찾으면 새 색으로 칠한다) */
  clearMarks(): void {
    if (this.isAlive()) this.release()
  }

  /** 칠한 것을 지우고 뗀다. 찾기가 고른 글만 풀고, 사람이 고른 글은 그대로 둔다. */
  close(): void {
    this.term.element?.removeEventListener('mousedown', this.releaseForMouse, { capture: true })
    if (!this.isAlive()) return // 터미널이 없어질 때 함께 정리됐다.
    if (this.isMatchSelected) this.term.clearSelection()
    this.isMatchSelected = false
    this.selectionWatch.dispose()
    this.release()
  }

  private search(query: string, direction: 'older' | 'newer'): void {
    const addon = this.attached()
    const options = OPTIONS[getTheme()]
    const step = (): boolean => (direction === 'older' ? addon.findPrevious(query, options) : addon.findNext(query, options))
    // 부품은 끝 줄에서 시작하면 처음으로 돌아가 찾지 않고 선택만 푼다. 한 번 더 부르면 처음부터 찾는다.
    if (!step()) step()
  }

  private attached(): SearchAddon {
    if (this.addon) return this.addon
    const addon = new SearchAddon({ highlightLimit: MAX_MATCHES })
    this.term.loadAddon(addon)
    // 부품은 찾은 글을 먼저 고르고 나서 결과를 알린다. 그 밖에 바뀐 선택은 사람이 고른 것이다.
    addon.onDidChangeResults(({ resultIndex, resultCount }) => {
      this.isMatchSelected = this.term.hasSelection()
      this.onResult({ index: resultIndex, count: resultCount })
    })
    this.addon = addon
    return addon
  }

  private release(): void {
    this.addon?.dispose()
    this.addon = null
  }

  /**
   * 터미널을 마우스로 누르면 다음에 찾을 때까지 부품을 뗀다.
   * 부품은 출력이 나올 때마다 다시 찾으며 선택을 바꾸므로, 두면 사람이 고르던 글이 풀리고 복사하려던 Ctrl+C가 멈추기가 된다.
   */
  private readonly releaseForMouse = (event: MouseEvent): void => {
    const isScrollbar = event.target instanceof Element && event.target.closest('.scrollbar') !== null
    if (event.button === 0 && !isScrollbar) this.release()
  }
}
