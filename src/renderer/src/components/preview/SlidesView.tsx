// 발표 자료(pptx): 장마다 글과 그림을 제자리에. (도형 꾸밈·그래프는 빠지므로 원본과 다를 수 있다고 알린다)
import { memo, useEffect, useMemo } from 'react'
import type { PreviewInfo } from '../../../../shared/previewKind'
import { isTooLarge } from '../../preview/officeZip'
import { readDeck, type Deck, type Slide, type SlideItem } from '../../preview/slides'
import { PreviewNote } from './PreviewNote'
import { useDocument } from './usePreview'
import { t } from '../../../../shared/i18n'

const percent = (value: number): string => `${value * 100}%`

/** 풀면 너무 큰 파일은 망가진 파일과 다르게 알린다 */
function readSlides(bytes: Uint8Array): Deck | 'too-large' {
  try {
    return readDeck(bytes)
  } catch (error) {
    if (isTooLarge(error)) return 'too-large'
    throw error
  }
}

/** 그림을 화면에 보일 주소. 쓰는 동안만 살려 둔다 */
function useImageUrl(image: Blob | undefined): string | null {
  const url = useMemo(() => (image ? URL.createObjectURL(image) : null), [image])
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])
  return url
}

function Item({ item }: { item: SlideItem }) {
  const url = useImageUrl(item.image)
  return (
    <div className="slide__item" style={{ left: percent(item.x), top: percent(item.y), width: percent(item.width), minHeight: percent(item.height), background: item.fill, color: item.color, justifyContent: item.anchor }}>
      {url && <img src={url} alt="" />}
      {item.table && (
        <table>
          <tbody>
            {item.table.map((row, index) => (
              <tr key={index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      )}
      {item.paragraphs.map((paragraph, index) => (
        <p key={index} style={{ textAlign: paragraph.align }}>
          {paragraph.bullet && '• '}
          {paragraph.runs.map((run, at) => (
            // 글자 크기는 장의 높이에 견준 값이라, 화면이 넓어지면 함께 커진다 (cqh)
            <span key={at} style={{ fontSize: `${run.size * 100}cqh`, fontWeight: run.isBold ? 700 : undefined, color: run.color }}>
              {run.text}
            </span>
          ))}
        </p>
      ))}
    </div>
  )
}

const SlidePage = memo(function SlidePage({ slide, ratio, number }: { slide: Slide; ratio: number; number: number }) {
  const backdrop = useImageUrl(slide.backdrop)
  return (
    <section className="slide" style={{ aspectRatio: String(ratio), background: slide.background ?? '#fff', color: slide.color }} aria-label={t('{0}장', number)}>
      {backdrop && <img className="slide__backdrop" src={backdrop} alt="" />}
      {slide.items.map((item, index) => (
        <Item key={index} item={item} />
      ))}
    </section>
  )
})

export default function SlidesView({ info, onNote }: { info: PreviewInfo; onNote(note: string): void }) {
  const loaded = useDocument(info, readSlides)
  const deck = loaded.state === 'ready' && loaded.data !== 'too-large' ? loaded.data : null
  useEffect(() => {
    if (deck) onNote(t('{0}장 · 글과 그림만 보여요', deck.slides.length))
  }, [deck, onNote])
  if (loaded.state === 'ready' && !deck) return <PreviewNote loaded={{ state: 'error', message: t('파일이 너무 커서 여기서는 보여 주지 않아요. [폴더에서 보기]로 열어 보세요.') }} />
  if (!deck) return <PreviewNote loaded={loaded} />
  return (
    <div className="slides">
      {deck.slides.map((slide, index) => (
        <SlidePage key={index} slide={slide} ratio={deck.ratio} number={index + 1} />
      ))}
    </div>
  )
}
