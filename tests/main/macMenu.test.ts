import { describe, expect, it, vi } from 'vitest'
import { macMenuTemplate } from '../../src/main/macMenu'

vi.mock('electron', () => ({ app: {}, Menu: {} }))

describe('맥 메뉴', () => {
  it('복사·붙여넣기·끄기가 있고, 앱 단축키와 겹치거나 화면을 새로 여는 항목은 없다', () => {
    const roles = macMenuTemplate('Grizz', true).flatMap(({ submenu }) => (Array.isArray(submenu) ? submenu.map(({ role }) => role) : []))
    expect(roles).toEqual(expect.arrayContaining(['copy', 'paste', 'cut', 'selectAll', 'quit', 'hide', 'minimize']))
    for (const role of ['close', 'reload', 'forceReload', 'zoomIn', 'resetZoom'] as const) expect(roles).not.toContain(role)
  })
})
