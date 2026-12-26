import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseSync, type ESTree } from 'vite'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { EN, fill, getLanguage, languageOf, setLanguage, subscribeLanguage, t, type TextKey } from '../../src/shared/i18n'
import { EN_MAIN } from '../../src/shared/i18n/enMain'
import { EN_UI } from '../../src/shared/i18n/enUi'
import { createTab } from '../../src/main/workspace/workspaceModel'
import { pickTabTitle } from '../../src/renderer/src/terminal/terminalTitle'
import { localTabTitle } from '../../src/shared/tabTitle'

const HANGUL = /[가-힣]/

afterEach(() => setLanguage('ko'))

describe('언어 고르기', () => {
  test('컴퓨터의 첫 언어가 한국어면 한국어, 아니면 영어', () => {
    expect(languageOf(['ko-KR', 'en-US'])).toBe('ko')
    expect(languageOf(['ko'])).toBe('ko')
    expect(languageOf(['en-US', 'ko-KR'])).toBe('en')
    expect(languageOf(['kok-IN'])).toBe('en') // 콘칸어
    expect(languageOf([])).toBe('en')
  })

  test('언어가 바뀔 때만 듣는 쪽에 알리고, 그만 들으면 알리지 않는다', () => {
    const listener = vi.fn()
    const stop = subscribeLanguage(listener)
    setLanguage('ko')
    expect(listener).not.toHaveBeenCalled()
    setLanguage('en')
    expect(getLanguage()).toBe('en')
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
    setLanguage('ko')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('글 옮기기', () => {
  test('한국어는 원문 그대로, 영어는 사전의 글', () => {
    expect(t('설정')).toBe('설정')
    setLanguage('en')
    expect(t('설정')).toBe('Settings')
  })

  test('값을 넣고, 값 속의 {1} 같은 글은 다시 바꾸지 않는다', () => {
    expect(t('{0} 닫기', '배송비')).toBe('배송비 닫기')
    expect(fill('{0}/{1}', ['{1}', 'b'])).toBe('{1}/b')
  })

  test('영어 복수형은 1이 아닐 때만 s', () => {
    setLanguage('en')
    expect(t('파일 {0}개가 바뀌었어요', 1)).toBe('1 file changed')
    expect(t('파일 {0}개가 바뀌었어요', 3)).toBe('3 files changed')
  })

  test('같은 한국어를 다르게 옮기는 구분(##)은 화면에 나오지 않는다', () => {
    expect(t('대기##task')).toBe('대기')
    setLanguage('en')
    expect([t('대기##task'), t('대기')]).toEqual(['Waiting', 'Idle'])
  })
})

describe('사전', () => {
  test('영어 글에 한글이 없고, 값 자리와 굵은 글씨 표시가 원문과 같다', () => {
    const marks = (text: string): string[] => [...new Set(text.match(/\{\d\}|<\/?b>/g) ?? [])].toSorted()
    for (const [korean, english] of Object.entries(EN)) {
      expect(english.trim(), korean).not.toBe('')
      expect(HANGUL.test(english), korean).toBe(false)
      expect(marks(english), korean).toEqual(marks(korean))
    }
  })

  test('두 사전에 같은 원문이 겹쳐 있지 않다 (한쪽을 고쳐도 다른 쪽이 덮지 않게)', () => {
    expect(Object.keys(EN_MAIN).filter((key) => key in EN_UI)).toEqual([])
  })
})

describe('앱이 붙인 터미널 이름', () => {
  test('보일 때만 지금 언어로 바꾸고, 다른 이름은 그대로 둔다', () => {
    setLanguage('en')
    expect(localTabTitle('터미널 12')).toBe('Terminal 12')
    expect(localTabTitle('터미널 정리')).toBe('터미널 정리')
    setLanguage('ko')
    expect(localTabTitle('Terminal 3')).toBe('터미널 3')
  })

  test('사용자가 직접 지은 이름은 바꾸지 않는다', () => {
    const tab = { id: 't1', projectId: 'p1', kind: 'shell' as const, title: '터미널 1' }
    setLanguage('en')
    expect(pickTabTitle(tab, null)).toBe('Terminal 1')
    expect(pickTabTitle({ ...tab, isRenamed: true }, null)).toBe('터미널 1')
  })

  test('언어를 바꾼 뒤 새로 열어도 보이는 이름이 겹치지 않는다', () => {
    const project = { id: 'p1', name: 'shop', path: 'C:\\shop' }
    const tab = { id: 't1', projectId: 'p1', kind: 'shell' as const, title: '터미널 1' }
    setLanguage('en')
    const made = createTab({ version: 1, projects: [project], tabs: [tab], activeProjectId: 'p1', activeTabIds: { p1: 't1' } }, 'p1', 'shell', 't2')
    expect(made.ok && made.data.tabs.map((item) => item.title)).toEqual(['터미널 1', 'Terminal 2'])
  })
})

/** 화면에 나오지 않거나 일부러 옮기지 않는 한글이 있는 곳 */
const KEPT: Record<string, RegExp> = {
  'main/userDataFolder.ts': /^멀티텀$/, // 옛 저장 폴더 이름
  'main/settings/settingsStore.ts': /^\[Grizz\]/, // 개발자용 기록
  'main/workspace/workspaceStore.ts': /^\[Grizz\]/,
  'main/orchestration/scriptGuard.ts': /^\[Grizz\]/,
  'main/speech/audio.ts': /시청해|구독과/, // 엔진이 지어내는 문장
  'main/speech/whisperEngine.ts': /^Claude, Codex, npm/, // 받아쓰기 용어 힌트
  'shared/tabTitle.ts': /터미널\|/, // 앱이 붙인 이름 알아보기
  'shared/speech.ts': /설치되지 않았어요/, // 화면이 이 글을 보고 내려받기를 띄우는 약속된 값
  'shared/ipc.ts': /^검사하지 못했어요$/, // 화면이 이 글을 보고 다른 안내를 고르는 약속된 값
  'renderer/src/components/FileIcon.tsx': /^한$/, // 한글 문서 아이콘 속 글자
  'renderer/src/components/SettingsDialog.tsx': /^(언어 · Language|한국어)$/, // 두 언어를 함께 적는다
  'renderer/src/preview/cellFormat.ts': /^(오전|오후|요일|[월화수목금토일]|yyyy"년".*|h"시".*)$/, // 엑셀 문서 속 날짜의 글자 (화면 글이 아니라 문서 내용)
  'renderer/src/terminal/terminalAppearance.ts': /^가나다/, // 글꼴 불러오기용
  'renderer/src/terminal/terminalLinks.ts': /입니다|PARTICLE|가-힣/ // 조사 알아보기
}

interface Found {
  text: string
  isWrapped: boolean
}

/** 소스에 적힌 한글 글(주석·정규식 빼고)과, 그 글이 t()에 들어 있거나 TextKey로 적힌 이름표인지 */
function koreanTexts(file: string): Found[] {
  const source = readFileSync(file, 'utf8')
  const found: Found[] = []
  const visit = (node: ESTree.Node, isWrapped: boolean): void => {
    const record = node as unknown as Record<string, unknown>
    if (/^TS.*Type$/.test(node.type)) return
    let inside = isWrapped
    if (node.type === 'CallExpression') inside = node.callee.type === 'Identifier' && ['t', 'tKeys', 'boldText'].includes(node.callee.name)
    if (node.type === 'VariableDeclarator' && /\bTextKey\b/.test(source.slice(node.id.start, node.id.end))) inside = true
    if (node.type === 'VariableDeclarator' && /_INFO$|_STATE$/.test(source.slice(node.id.start, node.id.end).split(':')[0])) inside = true
    const text =
      node.type === 'Literal' && typeof node.value === 'string'
        ? node.value
        : node.type === 'JSXText'
          ? node.value.trim()
          : node.type === 'TemplateLiteral'
            ? node.quasis.map((quasi) => quasi.value.raw).join('')
            : ''
    if (HANGUL.test(text)) found.push({ text, isWrapped: inside && node.type === 'Literal' })
    for (const value of Object.values(record)) {
      for (const child of Array.isArray(value) ? value : [value]) {
        if (child && typeof child === 'object' && typeof (child as ESTree.Node).type === 'string') visit(child as ESTree.Node, inside)
      }
    }
  }
  visit(parseSync(file, source).program, false)
  return found
}

test('소스에 옮기지 않은 한글 글이 없다 (새 글을 쓰면 t()로 감싸고 사전에 넣는다)', () => {
  const root = join(__dirname, '../../src')
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => /\.tsx?$/.test(path) && !path.startsWith('shared/i18n/'))
  const missed = files.flatMap((path) =>
    koreanTexts(join(root, path))
      .filter(({ text, isWrapped }) => !(isWrapped && (text as TextKey) in EN) && !KEPT[path]?.test(text))
      .map(({ text }) => `${path}: ${text}`)
  )
  expect(files.length).toBeGreaterThan(100)
  expect(missed).toEqual([])
})
