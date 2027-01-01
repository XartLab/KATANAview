// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverContent, PopoverTrigger, Button } from '@katana-ui/react'
import { SortableTable } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { use } from 'react'
import type { SyntheticEvent } from 'react'
import { UpDownContext } from './board-cell'
import { cnAmountText } from '../format'
import { STOCKS_SHOWN, type StockTouch } from './dragon-tiger-cells'

// 营业部 Top5 那一格（#2663）：前面一个「N 只」按钮，点开是它这一天碰过的每只票的买入、卖出、净额；后面最多 STOCKS_SHOWN 个票名小块（净买涨色、净卖跌色，
// 金额在悬停与弹层里，小块只写名字），点一个联动图表。
// 照 TSP 复盘页 DragonTigerCard 游资席位的「关联股票」（shy3130/tick-stock-panel 28c6fcb，frontend/src/custom/review/Page.tsx:1231 的 _DtSeatList，MIT，
// 2026-12-20 读，只学功能）：它展开整张卡片才看得到；我们一行里就能点到票，明细在弹层，不把表撑高。
// 弹层里的点击、按键不往外冒（弹层在 React 树里挂在这一行下面）。

const keep = (event: SyntheticEvent) => event.stopPropagation()
const amount = (value: number | null, signed = false) => (value === null ? '—' : cnAmountText(value, signed))
const tone = (value: number | null) => (value === null || value === 0 ? 'neutral' : value > 0 ? 'up' : 'down')

export function StockChipsCell({
  touches,
  shown = STOCKS_SHOWN,
  seat,
  onPick,
}: {
  touches: readonly StockTouch[]
  /** 画几个票名小块（格子窄时少画，见 cn-columns.tsx 的 ChipFit）；0 是只留「N 只」按钮。 */
  shown?: number
  /** 弹层头上的席位名。 */
  seat: string
  /** 点一只票：联动组换到它；不给就只看不点。 */
  onPick?: (symbol: string) => void
}) {
  const updown = use(UpDownContext)
  const { t } = useLingui()
  if (touches.length === 0) return '—'
  const pick = (symbol: string) => (event: SyntheticEvent) => {
    event.stopPropagation()
    onPick?.(symbol)
  }
  return (
    <span className="kc-an-touches">
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="kc-an-touches-count"
            aria-label={t`${seat} 这一天碰过的 ${touches.length} 只票`}
            onClick={keep}
            onKeyDown={keep}
          >
            {t`${touches.length} 只`}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          data-updown={updown}
          appearance={{ variant: 'bare' }}
          align="start"
          className="kc-an-seat-pop k-mat-overlay"
          onClick={keep}
          onKeyDown={keep}
          onPointerDown={keep}
        >
          <p className="kc-an-seat-pop-title">{t`${seat} · ${touches.length} 只`}</p>
          <SortableTable
            caption={seat}
            rows={touches}
            rowKey="symbol"
            presentation={{ variant: 'compact', className: 'kc-an-touch-table' }}
            columns={[
              {
                key: 'name',
                label: t`名称`,
                sortable: false,
                render: (touch) =>
                  onPick ? (
                    <Button variant="link" className="kc-an-cell-link" onClick={pick(touch.symbol)}>
                      {touch.name}
                    </Button>
                  ) : (
                    touch.name
                  ),
              },
              { key: 'buy', label: t`买入`, numeric: true, sortable: false, render: (touch) => amount(touch.buy) },
              { key: 'sell', label: t`卖出`, numeric: true, sortable: false, render: (touch) => amount(touch.sell) },
              {
                key: 'net',
                label: t`净额`,
                numeric: true,
                sortable: false,
                render: (touch) => <span className={`is-${tone(touch.net)}`}>{amount(touch.net, true)}</span>,
              },
            ]}
          />
        </PopoverContent>
      </Popover>
      {touches.slice(0, shown).map((touch) =>
        onPick ? (
          <Button
            variant="ghost"
            size="sm"
            key={touch.symbol}
            className={`kc-an-badge is-${tone(touch.net)} kc-an-touch`}
            title={t`${touch.name} 净额 ${amount(touch.net, true)}，点了联动图表`}
            onClick={pick(touch.symbol)}
            onKeyDown={keep}
          >
            {touch.name}
          </Button>
        ) : (
          <span
            key={touch.symbol}
            className={`kc-an-badge is-${tone(touch.net)}`}
            title={t`${touch.name} 净额 ${amount(touch.net, true)}`}
          >
            {touch.name}
          </span>
        ),
      )}
    </span>
  )
}
