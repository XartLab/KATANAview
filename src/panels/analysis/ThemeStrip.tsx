// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Pill } from '@katana-ui/react'
import { X } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { sameTheme } from '@katanaview/market/cn-themes'
import { focusText, gapTexts, moveOf, namedPools } from './theme-text'
import type { BoardThemes } from './use-theme-focus'

// 看板报头下面的一排题材（#3124）：名字、涨跌、涨停几只；涨跌是腾讯同名板块的，没有同名的写明是几只涨停票的平均。点一下整屏亮出它的票、别的变暗，再点一下取消。放不下横着滚。

export function ThemeStrip({ themes, onPick }: { themes: BoardThemes; onPick: (name: string) => void }) {
  const { t } = useLingui()
  const { focus, strip, tables } = themes
  const name = focus.status === 'none' ? '' : focus.name
  const list = useRef<HTMLDivElement>(null)
  // 从别的格子选的题材可能在右边看不见的地方：滚到它。
  useLayoutEffect(() => {
    const box = list.current
    const chip = box?.querySelector<HTMLElement>('[data-selected]')
    if (!box || !chip) return
    const left = chip.offsetLeft - box.offsetLeft
    if (left < box.scrollLeft || left + chip.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = left - 24
  }, [name])
  const text = focusText(focus)
  // 题材那张没取到时，左边写着了。
  const gaps = gapTexts([
    ...(tables.today.status === 'failed' ? [] : [[t`涨停原因`, tables.today] as const]),
    [t`前一个交易日的涨停原因`, tables.previous],
    ...namedPools(tables.pools),
    ...tables.boards.map((board, at) => [at === 0 ? t`概念板块行情` : t`行业板块行情`, board] as const),
    [t`腾讯板块成分`, themes.tencent],
  ]).join(t`；`)
  return (
    <div className="kc-theme-strip" role="group" aria-label={t`题材`}>
      <b className="kc-theme-strip-label">{strip.previous ? t`昨天的题材` : t`题材`}</b>
      {strip.chips.length > 0 ? (
        <div
          className="kc-theme-strip-list"
          ref={list}
          // 横着排的一条：竖向滚轮也往右走。
          onWheel={(event) => {
            if (event.deltaX === 0) event.currentTarget.scrollLeft += event.deltaY
          }}
        >
          {strip.chips.map((chip) => {
            const move = moveOf(chip.change)
            const on = sameTheme(chip.name, name)
            return (
              <Pill
                key={chip.name}
                size="sm"
                selected={on}
                title={
                  chip.change === null
                    ? t`${chip.name}：涨跌还没取到`
                    : chip.priced === 0
                      ? t`${chip.name}：腾讯同名板块 ${move.text}`
                      : t`${chip.name}：没对上腾讯的板块，这是认得出的 ${chip.priced} 只平均（含昨天涨停、今天没封住的）`
                }
                onClick={() => onPick(on ? '' : chip.name)}
              >
                {chip.name}
                {chip.priced > 0 && <span className="kc-theme-strip-count">{t`${chip.priced} 只涨停票平均`}</span>}
                <span className={`kc-theme-strip-move is-${move.tone}`}>{move.text}</span>
                <span className="kc-theme-strip-count">{t`涨停 ${chip.count} 只`}</span>
              </Pill>
            )
          })}
        </div>
      ) : (
        <span className="kc-theme-strip-empty">
          {tables.today.status === 'failed'
            ? t`题材没取到：${tables.today.reason}`
            : tables.today.status === 'loading' || tables.previous.status === 'loading'
              ? t`正在读取`
              : t`这一天没有涨停原因`}
        </span>
      )}
      {gaps !== '' && (
        <span className="kc-theme-strip-gaps" role="status" title={gaps}>
          {t`数据不全：${gaps}`}
        </span>
      )}
      {name !== '' && (
        <span className="kc-theme-strip-focus" role="status">
          <b>{t`选了「${name}」`}</b>
          <span className="kc-theme-strip-text" title={text}>
            {text}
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
      )}
    </div>
  )
}
