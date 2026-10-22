// SPDX-License-Identifier: AGPL-3.0-only
import { priceDecimals, resolveGrouping } from './grouping'
import { DropdownTool } from './MenuEntries'
import { useResolvedSymbol } from './resolve-symbol'
import type { MenuEntry, PanelContext } from './types'

/** 工具条上的价位合并（照 OpenMarket 的档位下拉）：可选档位随这个品种的最小价位与价格变；没有品种信息时不可用。设置键是 grouping。 */
export function GroupingTool({ ctx }: { ctx: PanelContext }) {
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready') {
    return (
      <button type="button" className="kc-tool kc-tool-text" disabled title="价位合并（选好品种后可用）">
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
  const label = (value: number) => (value * tick).toFixed(priceDecimals(tick, instrument.precision, value))
  const entries: MenuEntry[] = options.map((value) => ({
    type: 'item',
    label: label(value),
    checked: value === step,
    onSelect: () => ctx.dispatch({ type: 'set', key: 'grouping', value }),
  }))
  return (
    <DropdownTool
      title={`价位合并：${label(step)}`}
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
