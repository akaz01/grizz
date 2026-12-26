// 맥 화면 위쪽의 메뉴. 맥에서는 메뉴가 없으면 ⌘C·⌘V·⌘Q 같은 기본 키가 듣지 않는다.
// 앱 단축키(⌘W 탭 닫기 등)와 겹치는 항목은 넣지 않는다: 기본 메뉴의 ⌘W는 창을, ⌘R은 돌던 터미널을 모두 닫는다.
import { app, Menu, type MenuItemConstructorOptions } from 'electron'
import { t } from '../shared/i18n'
import { IS_MAC } from '../shared/platform'

const LINE: MenuItemConstructorOptions = { type: 'separator' }

export function macMenuTemplate(name: string, isDevelopment: boolean, quit: () => void): MenuItemConstructorOptions[] {
  return [
    {
      label: name,
      submenu: [
        { role: 'about', label: t('{0}에 관하여', name) },
        LINE,
        { role: 'hide', label: t('{0} 가리기', name) },
        { role: 'hideOthers', label: t('다른 앱 가리기') },
        { role: 'unhide', label: t('모두 보기') },
        LINE,
        // 일하는 AI가 있으면 묻는다 (quitQuestion)
        { label: t('{0} 끄기', name), accelerator: 'Command+Q', click: () => quit() }
      ]
    },
    {
      label: t('편집'),
      submenu: [
        { role: 'undo', label: t('되돌리기') },
        { role: 'redo', label: t('다시 하기') },
        LINE,
        { role: 'cut', label: t('잘라내기') },
        { role: 'copy', label: t('복사') },
        { role: 'paste', label: t('붙여넣기') },
        { role: 'selectAll', label: t('모두 고르기') }
      ]
    },
    {
      label: t('창'),
      submenu: [
        { role: 'minimize', label: t('창 내리기') },
        { role: 'togglefullscreen', label: t('전체 화면') },
        ...(isDevelopment ? [LINE, { role: 'toggleDevTools' } as const] : [])
      ]
    }
  ]
}

/** 지금 언어로 메뉴를 만든다. (언어를 바꾸면 다시 부른다) */
export function showMacMenu(quit: () => void): void {
  if (IS_MAC) Menu.setApplicationMenu(Menu.buildFromTemplate(macMenuTemplate(app.name, !app.isPackaged, quit)))
}
