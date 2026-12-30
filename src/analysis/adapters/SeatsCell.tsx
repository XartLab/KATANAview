// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import { SeatTable, type SeatTableLabels } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
import { seatSides, type SeatChip } from '@katanaview/market/cn-dragon-tiger-derived'
import { use } from 'react'
import type { ReactNode, SyntheticEvent } from 'react'
import { UpDownContext } from './board-cell'
import { seatOf } from './dragon-tiger-cells'

// 龙虎榜上榜个股那一格席位（#2663）：一排小块是按钮，点开是这只票的买入前五、卖出前五（KatanaUI 的 SeatTable，上下排）。
// 照 TSP 复盘页 DragonTigerCard 的「展开看席位明细」（shy3130/tick-stock-panel 28c6fcb，frontend/src/custom/review/Page.tsx:1286 起，MIT，2026-12-20 读，只学功能），
// 我们的不同：机构、北向标类别；营业部不编游资外号，写东方财富给的「近三月买入上榜次数 · 上榜后 3 天上涨概率」，人自己判断活跃不活跃。
// 弹层里的点击、按键不往外冒：弹层在 React 树里还挂在这一行下面，冒上去会触发行的联动。

const keep = (event: SyntheticEvent) => event.stopPropagation()

export function SeatsCell({
  chips,
  title,
  kinds,
  labels,
  children,
}: {
  chips: readonly SeatChip[]
  /** 弹层头上的一句：票名与上榜原因。 */
  title: string
  /** 类别 → 显示的字（机构、北向）。 */
  kinds: Readonly<Record<string, string>>
  labels: SeatTableLabels
  /** 格子里那一排小块。 */
  children: ReactNode
}) {
  const updown = use(UpDownContext)
  const { t } = useLingui()
  // 表里那一排小块怎么读（#2663 设计评审）：颜色是买卖方向，形状是类别；写在悬停里。弹层里不再重复（点开以后「点开看」是废话，表本身分了买卖两边）。
  const legend = t`点开看买入前五、卖出前五。小块：涨色是净买、跌色是净卖；带框的圆角小块是机构、北向，方角的是营业部。`
  // 「86 次 · 45%」：近三月买入上榜次数与上榜后 3 天上涨概率（口径见 wire/cn/dragon-tiger.ts）。概率取整：上游给到小数点后十几位，个位已够判断。
  const record = (chip: SeatChip) =>
    chip.times === null
      ? null
      : chip.rise === null
        ? t`${chip.times} 次`
        : t`${chip.times} 次 · ${Math.round(chip.rise)}%`
  const sides = seatSides(chips)
  const hasRecord = chips.some((chip) => chip.kind === 'branch' && chip.times !== null)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="kc-an-seats kc-an-seats-trigger"
          aria-label={t`${title}：买入前五与卖出前五席位`}
          title={legend}
          onClick={keep}
          onKeyDown={keep}
        >
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent
        data-updown={updown}
        appearance={{ variant: 'bare' }}
        align="end"
        className="kc-an-seat-pop k-mat-overlay"
        onClick={keep}
        onKeyDown={keep}
        onPointerDown={keep}
      >
        <p className="kc-an-seat-pop-title">{title}</p>
        <SeatTable
          buy={sides.buy.map((chip) => seatOf(chip, kinds, record))}
          sell={sides.sell.map((chip) => seatOf(chip, kinds, record))}
          labels={labels}
        />
        {hasRecord && (
          <p className="kc-an-seat-pop-note">
            {t`营业部后面的「次 · %」：近三月内这个营业部买入个股的上榜次数，以及所买个股上榜后 3 天的上涨概率（东方财富给的）。没有游资外号：没有可靠的公开来源。`}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
