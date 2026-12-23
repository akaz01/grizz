// AI가 쓴 글을 문단·제목·목록·코드·표로 그린다. (HTML로 해석하지 않고 글자 그대로 넣는다)
import { memo, type ReactNode } from 'react'
import { isSameBlock, parseBlocks, parseInline, type ChatBlock } from '../state/chatMarkdown'

// 덩어리는 끝에만 더해지므로 순서 번호를 열쇠로 써도 자리가 바뀌지 않는다.
function inline(text: string): ReactNode[] {
  return parseInline(text).map((part, index) => {
    if (part.style === 'bold') return <b key={index}>{part.text}</b>
    if (part.style === 'code') return <code key={index} className="chat__snippet">{part.text}</code>
    return part.text
  })
}

function Table({ rows: [head, ...body] }: { rows: string[][] }) {
  return (
    <div className="chat__table">
      <table>
        <thead>
          <tr>{head.map((cell, index) => <th key={index}>{inline(cell)}</th>)}</tr>
        </thead>
        <tbody>
          {body.map((row, index) => (
            <tr key={index}>{row.map((cell, column) => <td key={column}>{inline(cell)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const Block = memo(function Block({ block }: { block: ChatBlock }) {
  switch (block.kind) {
    case 'text':
      return <p className="chat__text">{inline(block.text)}</p>
    case 'heading':
      return <div className="chat__heading" role="heading" aria-level={3}>{inline(block.text)}</div>
    case 'quote':
      return <blockquote className="chat__quote">{inline(block.text)}</blockquote>
    case 'code':
      return <pre className="chat__code">{block.text}</pre>
    case 'rule':
      return <hr className="chat__rule" />
    case 'table':
      return <Table rows={block.rows} />
    case 'list':
      return (
        <ul className="chat__items">
          {block.items.map((item, index) => (
            <li key={index} className={`chat__item chat__item--${item.depth}`}>
              <span className="chat__marker">{item.marker}</span>
              <span className="chat__item-text">{inline(item.text)}</span>
            </li>
          ))}
        </ul>
      )
  }
}, (before, after) => isSameBlock(before.block, after.block))

export const ChatText = memo(function ChatText({ text }: { text: string }) {
  return parseBlocks(text).map((block, index) => <Block key={index} block={block} />)
})
