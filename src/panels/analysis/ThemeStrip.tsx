// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { sameTheme } from '@katanaview/market/cn-themes'
import { useLayoutEffect, useRef, useState } from 'react'
import { ThemeIcon } from '../../analysis/adapters/ThemeIcon'
import { focusText, gapTexts, moveOf, namedPools } from './theme-text'
import { useListMotion } from '../../ui/board-motion'
import type { BoardThemes } from './use-theme-focus'

// 看板顶上的一排题材（#3124）：等宽的小格，图标、名字、涨跌、涨停几只；涨跌是腾讯同名板块的，没有同名的写明是几只涨停票的平均；点一下整屏亮出它的票、别的变暗，再点一下取消。
// 放不下横着滚。选了以后右边多一块，写它的票是按什么认出来的。

export function ThemeStrip({ themes, onPick }: { themes: BoardThemes; onPick: (name: string) => void }) {
  const { t } = useLingui()
  const { focus, strip, tables } = themes
  const name = focus.status === 'none' ? '' : focus.name
  const list = useRef<HTMLDivElement>(null)
  // 从别的格子选的题材可能在右边看不见的地方：滚到它。
  useLayoutEffect(() => {
    const box = list.current
    const chip = box?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!box || !chip) return
    const left = chip.offsetLeft - box.offsetLeft
    if (left < box.scrollLeft || left + chip.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = left - 24
  }, [name])
  useListMotion(list, name)
  const text = focusText(focus)
  // 只有 1 只涨停的一大串收成一个「其余 N 个」：前面几个才是当天的主线。选中的那个、没有一个到 2 只的日子、只有三个以内的照常都写。
  const [open, setOpen] = useState(false)
  const lone = strip.chips.filter((chip) => chip.count < 2 && !sameTheme(chip.name, name))
  const folds = lone.length > 3 && lone.length < strip.chips.length
  const chips = folds && !open ? strip.chips.filter((chip) => !lone.includes(chip)) : strip.chips
  // 题材那张没取到时，左边写着了。
  const gaps = gapTexts([
    ...(tables.today.status === 'failed' ? [] : [[t`涨停原因`, tables.today] as const]),
    [t`前一个交易日的涨停原因`, tables.previous],
    ...namedPools(tables.pools),
    ...tables.boards.map((board, at) => [at === 0 ? t`概念板块行情` : t`行业板块行情`, board] as const),
    [t`腾讯板块成分`, themes.tencent],
  ]).join(t`；`)
  const listed = chips.some((chip) => sameTheme(chip.name, name))
  const opened =
    name === '' ? null : (
      <span key="open" className="kc-theme-strip-focus" role="status" data-open="">
        <span className="kc-theme-strip-text" title={text}>
          {!listed && <b>{t`选了「${name}」`}</b>} {text}
        </span>
        <button
          type="button"
          className="kc-board-ctl"
          aria-label={t`取消选中「${name}」`}
          title={t`取消选中「${name}」`}
          onClick={() => onPick('')}
        >
          <X aria-hidden="true" />
        </button>
      </span>
    )
  return (
    <div className="kc-theme-strip" role="group" aria-label={t`题材`}>
      {strip.previous && <b className="kc-theme-strip-label">{t`昨天的题材`}</b>}
      {strip.chips.length > 0 ? (
        <div
          className="kc-theme-strip-list"
          data-picked={opened ? '' : undefined}
          ref={list}
          // 横着排的一条：竖向滚轮也往右走。
          onWheel={(event) => {
            if (event.deltaX === 0) event.currentTarget.scrollLeft += event.deltaY
          }}
        >
          {!listed && opened}
          {chips.map((chip) => {
            const move = moveOf(chip.change)
            const on = sameTheme(chip.name, name)
            return [
              <button
                key={chip.name}
                type="button"
                aria-pressed={on}
                data-tone={move.tone}
                title={
                  chip.change === null
                    ? t`${chip.name}：涨跌还没取到`
                    : chip.priced === 0
                      ? t`${chip.name}：腾讯同名板块 ${move.text}`
                      : t`${chip.name}：没对上腾讯的板块，这是 ${chip.priced} 只涨停票的平均`
                }
                onClick={() => onPick(on ? '' : chip.name)}
              >
                <ThemeIcon name={chip.name} size={16} />
                <span>{chip.name}</span>
                <b>
                  {move.text}
                  {chip.priced > 0 && <i>{t`均`}</i>}
                </b>
                <em aria-label={t`涨停 ${chip.count} 只`}>{chip.count}</em>
              </button>,
              on ? opened : null,
            ]
          })}
          {folds && (
            <button
              type="button"
              className="kc-theme-strip-rest"
              aria-expanded={open}
              title={t`${lone.length} 个题材各只有 1 只涨停`}
              onClick={() => setOpen(!open)}
            >
              {open ? t`收起` : t`其余 ${lone.length} 个`}
            </button>
          )}
        </div>
      ) : (
        <span className="kc-theme-strip-empty">
          {tables.today.status === 'failed' ? (
            t`题材没取到：${tables.today.reason}`
          ) : tables.today.status === 'loading' || tables.previous.status === 'loading' ? (
            <Skeleton label={t`正在读取`} shape="strip" lines={10} motion="still" />
          ) : (
            t`这一天没有涨停原因`
          )}
        </span>
      )}
      {gaps !== '' && (
        // 只占四个字，缺哪张、缺几只放悬停和读屏：长句会把后面的题材挤成半个。
        <span className="kc-theme-strip-gaps" role="status" title={gaps} aria-label={t`数据不全：${gaps}`}>
          {t`数据不全`}
        </span>
      )}
    </div>
  )
}
