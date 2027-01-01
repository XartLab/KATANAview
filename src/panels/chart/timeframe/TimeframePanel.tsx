// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { Trans, useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { ChevronDown, Plus, Star, Trash2 } from 'lucide-react'
import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { NumberInput } from '../../../ui/NumberInput'
import { hotkeyKeys } from '../../../hotkeys/match'
import type { HotkeyId } from '../../../hotkeys/hotkey-table'
import { Keys } from '../../../ui/Keys'
import { usePanelHost } from '../../kit/host'
import type { PanelContext } from '../../kit/types'
import { set } from '../shared'
import {
  chooseInterval,
  favoriteKeys,
  SECTIONS,
  sectionRows,
  showsLoadDays,
  toggleFavorite,
  type TimeframeRow,
} from './timeframes'

// 周期面板（工具条上的周期按钮点开，或窄了进 ⋮ 之后的对话框）：照 TradingView 的周期下拉，一列分节的面板，不是子菜单。
// 顶上「添加自定义…」，每节一个可折叠的节头，每行一个周期、右边一颗星；点一行立刻切过去，没有 Apply。
// 节按 ATAS 的柱种分，预设和排序在 timeframes.ts。底下一行「加载天数」照 ATAS 周期面板底下的 Set dates › Days count，
// 跟设置 › 来源里的「加载天数」是同一项。折叠的节、自定义的周期是跨工作区的个人偏好。
// 行为出处：TradingView 周期下拉（2026-10-10 读自 tradingview.com，#221 补记）；ATAS X 周期网格（2026-10-10，#221）。
//
// 键盘：↑ / ↓ 在「添加自定义」、节头、各行之间移动（Home / End 到头尾），Enter 选中，Esc 关；星和删除图标用 Tab 到。

export function TimeframePanel({
  ctx,
  onPicked,
  onAdd,
}: {
  ctx: PanelContext
  /** 选了一行（面板该关了）。 */
  onPicked: () => void
  /** 点「添加自定义…」。 */
  onAdd: () => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const customs = useSelector(host.store, (state) => state.prefs.customIntervals)
  const folds = useSelector(host.store, (state) => state.prefs.timeframeFolds)
  const rootRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const ids = useId()
  const { settings } = ctx
  const shortcuts = new Map(
    favoriteKeys(settings.favoriteTimeframes)
      .slice(0, 10)
      .map((key, i) => {
        const combo = hotkeyKeys(`chart.favorite.${(i + 1) % 10}` as HotkeyId)
        return [key, combo && <Keys combo={combo} />]
      }),
  )

  // 打开时把当前的周期放到可见处（它在列表中间时，不用自己去找）。
  useEffect(() => {
    const scroller = scrollRef.current
    const row = scroller?.querySelector<HTMLElement>('[aria-current="true"]')
    if (scroller && row) scroller.scrollTop = row.offsetTop - (scroller.clientHeight - row.offsetHeight) / 2
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    if ((event.target as HTMLElement).closest('input')) return
    const stops = [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-nav]') ?? [])].filter(
      (stop) => !stop.closest('[hidden]'),
    )
    if (stops.length === 0) return
    // 焦点在行上的星或删除图标时，从这一行的主按钮起算。
    const focused = document.activeElement as HTMLElement | null
    const from = stops.indexOf(focused?.closest('li')?.querySelector<HTMLElement>('[data-nav]') ?? focused!)
    const to =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? stops.length - 1
          : Math.min(stops.length - 1, Math.max(0, from + (event.key === 'ArrowDown' ? 1 : -1)))
    event.preventDefault()
    stops[to].focus()
  }

  const pick = (row: TimeframeRow) => {
    chooseInterval(ctx, row.interval)
    onPicked()
  }
  const star = (row: TimeframeRow) =>
    set(ctx, 'favoriteTimeframes', toggleFavorite(settings.favoriteTimeframes, row.key))
  const remove = (row: TimeframeRow) => {
    host.removeCustomInterval(row.key)
    // 删掉的周期不再留在收藏里（不然工具条上还有它，面板里却找不到）。
    if (row.favorite) star(row)
  }

  return (
    <div ref={rootRef} className="kc-tf-panel" onKeyDown={onKeyDown}>
      <Button variant="ghost" size="sm" className="kc-tf-add" data-nav onClick={onAdd}>
        <Plus aria-hidden="true" />
        <Trans>添加自定义…</Trans>
      </Button>
      <div ref={scrollRef} className="kc-tf-scroll">
        {SECTIONS.map((section) => {
          const rows = sectionRows(section, { settings, customs })
          const folded = folds.includes(section.id)
          const listId = `${ids}-${section.id}`
          return (
            <div key={section.id} className="kc-tf-section" role="group" aria-label={section.name}>
              <Button
                variant="ghost"
                className="kc-tf-head"
                data-nav
                aria-expanded={!folded}
                aria-controls={listId}
                onClick={() => host.toggleTimeframeFold(section.id)}
              >
                <span>{section.name}</span>
                <ChevronDown className="kc-tf-fold" aria-hidden="true" />
              </Button>
              <ul id={listId} className="kc-tf-list" hidden={folded}>
                {rows.map((row) => (
                  <li key={row.key} className="kc-tf-row">
                    <Button
                      variant="ghost"
                      className="kc-tf-pick"
                      data-nav
                      aria-current={row.current ? 'true' : undefined}
                      onClick={() => pick(row)}
                    >
                      <span className="kc-tf-check" aria-hidden="true">
                        {row.current ? '✓' : ''}
                      </span>
                      {row.label}
                    </Button>
                    {shortcuts.get(row.key)}
                    {row.custom && (
                      <Button
                        variant="icon"
                        size="icon"
                        className="kc-tf-del"
                        aria-label={t`删除 ${row.label}`}
                        title={t({ message: '删除这个自定义周期', context: 'tooltip' })}
                        onClick={() => remove(row)}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    )}
                    <Button
                      variant="icon"
                      size="icon"
                      className="kc-tf-star"
                      aria-pressed={row.favorite}
                      aria-label={t`收藏 ${row.label}`}
                      title={row.favorite ? t`取消收藏` : t`收藏（出现在工具条上）`}
                      onClick={() => star(row)}
                    >
                      <Star aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
      {showsLoadDays(settings, ctx.instance.config.layers) && (
        <div
          className="kc-tf-days"
          title={t({
            message: '从逐笔建柱，加载几天的逐笔，今天从 UTC 0 点算起，跟设置来源里的加载天数是同一项',
            context: 'tooltip',
          })}
        >
          <span>
            <Trans>加载天数</Trans>
          </span>
          <NumberInput
            label={t`加载天数`}
            size="sm"
            width={72}
            min={1}
            max={30}
            value={Number(settings.loadDays)}
            onValue={(days) => set(ctx, 'loadDays', days)}
          />
        </div>
      )}
    </div>
  )
}
