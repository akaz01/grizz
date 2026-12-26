import { toMacKeys } from '../../src/renderer/src/shortcuts/macKeys'
import { describe, expect, it } from 'vitest'
import { matchShortcut as match, type KeyInput, type ShortcutAction } from '../../src/renderer/src/shortcuts/shortcutMap'

function key(code: string, modifiers: Partial<KeyInput> = {}): KeyInput {
  return { code, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...modifiers }
}

const matchShortcut = (input: KeyInput): ShortcutAction | null => match(input, false)

describe('맥의 단축키', () => {
  const onMac = (code: string, modifiers: Partial<KeyInput> = {}): ShortcutAction | null => match(key(code, modifiers), true)
  const command = { metaKey: true }
  const commandShift = { metaKey: true, shiftKey: true }

  it('⌘ 중심으로 쓴다', () => {
    const codes = ['Digit1', 'Digit9', 'Period', 'KeyF', 'KeyP', 'KeyT', 'KeyW', 'KeyB', 'KeyJ', 'Comma', 'Slash']
    expect(codes.map((code) => onMac(code, command)?.type)).toEqual(['goToTab', 'goToLastTab', 'nextTodo', 'findInTerminal', 'openFinder', 'newTab', 'closeTab', 'toggleSidebar', 'switchFocus', 'openSettings', 'toggleHelp'])
    expect(['ArrowUp', 'ArrowDown', 'KeyG', 'KeyE', 'KeyO'].map((code) => onMac(code, commandShift)?.type)).toEqual(['cycleProject', 'cycleProject', 'toggleGrid', 'toggleFiles', 'toggleOrchPanel'])
    expect([onMac('F1')?.type, onMac('F6')?.type]).toEqual(['toggleHelp', 'switchFocus'])
  })

  it('Ctrl은 탭 넘기기와 숫자 1 왼쪽 키만 쓰고, 나머지는 터미널 속 프로그램에 넘긴다', () => {
    expect([onMac('Tab', { ctrlKey: true }), onMac('Tab', { ctrlKey: true, shiftKey: true }), onMac('Backquote', { ctrlKey: true })]).toEqual([{ type: 'cycleTab', delta: 1 }, { type: 'cycleTab', delta: -1 }, { type: 'toggleGlobalShell' }])
    for (const code of ['Digit1', 'KeyC', 'KeyW', 'KeyV', 'Comma', 'KeyT']) for (const shiftKey of [false, true]) expect(onMac(code, { ctrlKey: true, shiftKey })).toBeNull()
  })

  it('맥의 기본 키(복사·붙여넣기·끄기·가리기)는 건드리지 않는다', () => {
    for (const code of ['KeyC', 'KeyV', 'KeyX', 'KeyA', 'KeyZ', 'KeyQ', 'KeyH', 'KeyM', 'Backquote', 'Tab']) expect(onMac(code, command)).toBeNull()
    expect(onMac('KeyF', { metaKey: true, ctrlKey: true })).toBeNull()
  })

  it('보이는 글도 맥의 키로 바꾼다', () => {
    expect(['Ctrl+Shift+1', 'Ctrl+1 ~ Ctrl+8', 'Ctrl+Tab / Ctrl+Shift+Tab', 'Ctrl+Shift+↑ / ↓', 'Ctrl+`', 'Hold Ctrl', '파일 찾기(Ctrl+Shift+P)', 'Ctrl+Shift+G'].map(toMacKeys)).toEqual(['⌘T', '⌘1 ~ ⌘8', '⌃Tab / ⌃⇧Tab', '⌘⇧↑ / ↓', '⌃`', 'Hold ⌘', '파일 찾기(⌘P)', '⌘⇧G'])
  })
})

describe('matchShortcut', () => {
  it('Ctrl+1~8은 그 번호의 탭, Ctrl+9는 마지막 탭', () => {
    expect(matchShortcut(key('Digit1', { ctrlKey: true }))).toEqual({ type: 'goToTab', index: 0 })
    expect(matchShortcut(key('Digit8', { ctrlKey: true }))).toEqual({ type: 'goToTab', index: 7 })
    expect(matchShortcut(key('Digit9', { ctrlKey: true }))).toEqual({ type: 'goToLastTab' })
    expect(matchShortcut(key('Period', { ctrlKey: true }))).toEqual({ type: 'nextTodo' })
    expect(matchShortcut(key('Period', { ctrlKey: true, shiftKey: true }))).toBeNull()
  })

  it('Ctrl+Tab / Ctrl+Shift+Tab은 다음·이전 탭', () => {
    expect(matchShortcut(key('Tab', { ctrlKey: true }))).toEqual({ type: 'cycleTab', delta: 1 })
    expect(matchShortcut(key('Tab', { ctrlKey: true, shiftKey: true }))).toEqual({ type: 'cycleTab', delta: -1 })
  })

  it('Ctrl+Shift+↑↓는 위·아래 프로젝트', () => {
    expect(matchShortcut(key('ArrowUp', { ctrlKey: true, shiftKey: true }))).toEqual({ type: 'cycleProject', delta: -1 })
    expect(matchShortcut(key('ArrowDown', { ctrlKey: true, shiftKey: true }))).toEqual({ type: 'cycleProject', delta: 1 })
  })

  it('Ctrl+Shift+1은 새 터미널 (한글 자판의 Shift+숫자 = 기호여도 동작). 특정 AI를 여는 키는 없다', () => {
    expect(matchShortcut(key('Digit1', { ctrlKey: true, shiftKey: true }))).toEqual({ type: 'newTab' })
    expect(matchShortcut(key('Digit2', { ctrlKey: true, shiftKey: true }))).toBeNull()
    expect(matchShortcut(key('Digit3', { ctrlKey: true, shiftKey: true }))).toBeNull()
  })

  it('나머지 앱 단축키', () => {
    expect(matchShortcut(key('KeyW', { ctrlKey: true, shiftKey: true }))).toEqual({ type: 'closeTab' })
    expect(matchShortcut(key('KeyB', { ctrlKey: true, shiftKey: true }))).toEqual({ type: 'toggleSidebar' })
    expect(matchShortcut(key('KeyG', { ctrlKey: true, shiftKey: true }))).toEqual({ type: 'toggleGrid' })
    expect(matchShortcut(key('KeyF', { ctrlKey: true, shiftKey: true }))).toEqual({ type: 'findInTerminal' })
    expect(matchShortcut(key('F6'))).toEqual({ type: 'switchFocus' })
    expect(matchShortcut(key('Comma', { ctrlKey: true }))).toEqual({ type: 'openSettings' })
    expect(matchShortcut(key('Backquote', { ctrlKey: true }))).toEqual({ type: 'toggleGlobalShell' })
    expect(matchShortcut(key('Backquote', { ctrlKey: true, shiftKey: true }))).toBeNull()
    expect(matchShortcut(key('F1'))).toEqual({ type: 'toggleHelp' })
  })

  it.each([
    ['Ctrl+C (셸의 중단 키)', key('KeyC', { ctrlKey: true })],
    ['Ctrl+W (셸의 단어 지우기)', key('KeyW', { ctrlKey: true })],
    ['Ctrl+F (셸의 한 글자 앞으로)', key('KeyF', { ctrlKey: true })],
    ['Alt+T (Claude의 생각 모드)', key('KeyT', { altKey: true })],
    ['Alt+B (셸의 단어 이동)', key('KeyB', { altKey: true })],
    ['Ctrl+Alt+1', key('Digit1', { ctrlKey: true, altKey: true })],
    ['그냥 글자', key('KeyA')]
  ])('%s 는 터미널 프로그램에 그대로 넘긴다', (_name, input) => {
    expect(matchShortcut(input)).toBeNull()
  })
})
