// 메인으로 들어온 요청이 믿을 만한 곳에서 왔는지 확인하는 도구
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'

export type IpcEvent = IpcMainEvent | IpcMainInvokeEvent

/** iframe 등이 아닌 앱 화면 본체가 보낸 요청인지 확인한다. */
export function fromMainFrame(event: IpcEvent): boolean {
  const frame = event.senderFrame
  const main = event.sender.mainFrame
  return frame !== null && frame.processId === main.processId && frame.routingId === main.routingId
}
