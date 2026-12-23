import { describe, expect, it } from 'vitest'
import { appendMention, pastedImageOf } from '../../src/renderer/src/state/inputBridge'

const image = { type: 'image/png' } as File
const clipboard = (text: string, files: File[]): Pick<DataTransfer, 'getData' | 'files'> => ({
  getData: () => text,
  files: files as unknown as FileList
})

describe('붙여넣기에서 그림 고르기', () => {
  it('그림만 있으면 그 그림을 고른다', () => {
    expect(pastedImageOf(clipboard('', [image]))).toBe(image)
  })

  it('글이 함께 있으면(엑셀·워드에서 복사) 보통 글 붙여넣기로 둔다', () => {
    expect(pastedImageOf(clipboard('가\t나', [image]))).toBeNull()
  })

  it('그림이 아닌 파일이나 빈 붙여넣기는 건드리지 않는다', () => {
    expect(pastedImageOf(clipboard('', [{ type: 'application/pdf' } as File]))).toBeNull()
    expect(pastedImageOf(clipboard('', []))).toBeNull()
    expect(pastedImageOf(null)).toBeNull()
  })
})

describe('그림 경로를 쓰던 글 뒤에 붙이기', () => {
  it('쓰던 글을 지우지 않고 한 칸 띄워 붙이고, 이어 쓰게 한 칸을 남긴다', () => {
    expect(appendMention('이 화면 고쳐 줘 ', '@a.png')).toBe('이 화면 고쳐 줘 @a.png ')
    expect(appendMention('', '@a.png')).toBe('@a.png ')
  })
})
