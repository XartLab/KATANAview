// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { ScanSearch } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Tooltip } from './Tooltip'

// 标注的计数定位条（#2793）：数一块内容里有几处标注（TextMark 的第一截），一行写「有 N 处…」；点它依次滚到下一处、短暂高亮，
// 行尾写到了第几处和那一处的理由（悬停也能看，但定位时不用再去悬停）。0 处什么都不画。
// 数的是画出来的标注（DOM），不另算一遍：Markdown 的标注是画完以后才挂上的，用 MutationObserver 跟着数，写到一半、重画都对得上。
// 高亮只在定位那一下（data-located，样式在 ui.css，时长与曲线用 motion token）；行情这类高频刷新的面不用这个件。
// 通用件，应搬到 KatanaUI（跟 TextMark 一起）。

const HEAD = '.k-mark[data-mark-head]'

export function MarkCounter({
  scope,
  summary,
  className,
}: {
  /** 数哪一块：从这一条往外找最近的、匹配这个选择器的元素。 */
  scope: string
  /** 一共几处时这一行写什么（调用方按场合写，例：「这条回答里有 N 处像买卖指令的措辞」）。 */
  summary: (count: number) => string
  className?: string
}) {
  const { t } = useLingui()
  const anchor = useRef<HTMLSpanElement>(null)
  const [count, setCount] = useState(0)
  const [at, setAt] = useState<{ index: number; label: string } | null>(null)

  useLayoutEffect(() => {
    const root = anchor.current?.closest(scope)
    if (!root) return
    const recount = () => setCount(root.querySelectorAll(HEAD).length)
    recount()
    const observer = new MutationObserver(recount)
    observer.observe(root, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [scope])

  const go = (step: 1 | -1) => {
    const heads = [...(anchor.current?.closest(scope)?.querySelectorAll<HTMLElement>(HEAD) ?? [])]
    if (heads.length === 0) return
    const index = at === null ? (step === 1 ? 0 : heads.length - 1) : (at.index + step + heads.length) % heads.length
    const node = heads[index]!
    // 折起来的（稿里「n 句没显示」）先展开，不然滚不过去、也看不见。
    for (let fold = node.closest('details'); fold; fold = fold.parentElement?.closest('details') ?? null)
      fold.open = true
    node.scrollIntoView({ block: 'center', behavior: 'smooth' })
    node.focus({ preventScroll: true })
    // 重放高亮：先摘掉（连上一处还没闪完的一起摘，一次只亮一处）、强制重排一次再挂上，连点同一处也会再闪一下。
    for (const head of heads) head.removeAttribute('data-located')
    node.getBoundingClientRect()
    node.setAttribute('data-located', '')
    node.addEventListener('animationend', () => node.removeAttribute('data-located'), { once: true })
    setAt({ index, label: node.dataset.label ?? '' })
  }

  const shown = at !== null && at.index < count ? at : null
  const nth = (shown?.index ?? 0) + 1
  if (count === 0) return <span ref={anchor} hidden />
  return (
    <span ref={anchor} className={`k-mark-counter${className ? ` ${className}` : ''}`}>
      <Tooltip label={t`点一下到下一处，按住 Shift 点到上一处`} side="top">
        <Button
          variant="ghost"
          size="sm"
          className="k-mark-counter-button"
          onClick={(event) => go(event.shiftKey ? -1 : 1)}
        >
          <ScanSearch aria-hidden="true" />
          <span>{summary(count)}</span>
          {shown && <span className="k-mark-counter-at">{t`第 ${nth} / ${count} 处`}</span>}
        </Button>
      </Tooltip>
      {shown && (
        <span className="k-mark-counter-reason" role="status">
          {shown.label}
        </span>
      )}
    </span>
  )
}
