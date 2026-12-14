// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { pricePrecision } from '@katanaview/market/rules'
import { priceDecimals, resolveGrouping } from './grouping'
import { DropdownTool } from './MenuEntries'
import { useResolvedSymbol } from './resolve-symbol'
import type { MenuEntry, PanelContext } from './types'

/** 工具条上的价位合并（照 OpenMarket 的档位下拉）：可选档位随这个品种的最小价位与价格变；没有品种信息时不可用。设置键是 grouping。 */
export function GroupingTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready') {
    return (
      <button
        type="button"
        className="kc-tool kc-tool-text"
        disabled
        title={t({ message: `价位合并（选好品种后可用）`, context: 'tooltip' })}
      >
        —
        <span className="kc-caret" aria-hidden="true">
          ▾
        </span>
      </button>
    )
  }
  const { instrument, quote } = resolved
  const { tick, options, step } = resolveGrouping(
    instrument.tickSize,
    quote?.last ?? null,
    Number(ctx.settings.grouping),
  )
  const label = (value: number) => (value * tick).toFixed(priceDecimals(tick, pricePrecision(instrument), value))
  // 存的不是可选档位（0、或换品种后失效的）就是在用自动档，设置窗里也写「自动」。
  const auto = !options.includes(Number(ctx.settings.grouping))
  const entries: MenuEntry[] = [
    {
      type: 'item',
      label: t`自动`,
      checked: auto,
      onSelect: () => ctx.dispatch({ type: 'set', key: 'grouping', value: 0 }),
    },
    ...options.map((value): MenuEntry => ({
      type: 'item',
      label: label(value),
      checked: !auto && value === step,
      onSelect: () => ctx.dispatch({ type: 'set', key: 'grouping', value }),
    })),
  ]
  return (
    <DropdownTool
      title={
        auto
          ? t({ message: `价位合并：${label(step)}（自动）`, context: 'tooltip' })
          : t({ message: `价位合并：${label(step)}`, context: 'tooltip' })
      }
      label={
        <>
          {label(step)}
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={entries}
      className="kc-tool-text"
    />
  )
}
