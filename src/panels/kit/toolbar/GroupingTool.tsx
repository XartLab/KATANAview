// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { pricePrecision } from '@katanaview/market/rules'
import { GROUPING_SHARE, priceDecimals, resolveGrouping } from './grouping'
import { DropdownTool } from './MenuEntries'
import { useResolvedSymbol } from '../symbol/resolve-symbol'
import type { MenuEntry, PanelContext } from '../types'

/**
 * 工具条上的价位合并（照 OpenMarket 的档位下拉）：可选档位随这个品种的最小价位与价格变；没有品种信息时不可用。设置键是 grouping。
 * autoStep：自动时面板自己挑出的档（热力图的成交量场按 K 线挑），给了就显示它，不显示按价格算的默认档。
 * share：可选档位最粗到价格的多少（自动挑的档会比默认的粗时放宽，让下拉里选得到自动挑出的那一档）。
 */
export function GroupingTool({
  ctx,
  autoStep = null,
  share = GROUPING_SHARE,
}: {
  ctx: PanelContext
  autoStep?: number | null
  share?: number
}) {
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
    share,
  )
  const label = (value: number) => (value * tick).toFixed(priceDecimals(tick, pricePrecision(instrument), value))
  // 存的不是可选档位（0、或换品种后失效的）就是在用自动档，设置窗里也写「自动」。
  const auto = !options.includes(Number(ctx.settings.grouping))
  const shown = auto && autoStep !== null ? autoStep : step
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
          ? t({ message: `价位合并：${label(shown)}（自动）`, context: 'tooltip' })
          : t({ message: `价位合并：${label(shown)}`, context: 'tooltip' })
      }
      label={
        <>
          {label(shown)}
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
