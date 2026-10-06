import { useSelector } from '@tanstack/react-store'
import { feedFor, useDirectory } from '../../connections/data-sources'
import { usePanelHost } from '../kit/host'
import { DropdownTool } from '../kit/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'
import { priceDecimals, resolveGrouping } from './dom-model'

/** 工具条上的价位合并（照 OpenMarket 的档位下拉）：可选档位随这个品种的价格变；没有品种信息时不可用。 */
export function GroupingTool({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const symbol = ctx.instance.symbol
  const feed = symbol ? feedFor(symbol, connections) : null
  const directory = useDirectory(feed ? connections : [])
  const instrument = symbol ? directory?.byRef.get(symbol) : undefined
  if (!symbol || !instrument) {
    return <button type="button" className="kc-tool kc-tool-text" disabled title="价位合并（选好品种后可用）">—<span className="kc-caret" aria-hidden="true">▾</span></button>
  }
  const { tick, options, step } = resolveGrouping(instrument.precision, directory?.quotes.get(symbol)?.last ?? null, Number(ctx.settings.grouping))
  const label = (value: number) => (value * tick).toFixed(priceDecimals(instrument.precision, value))
  const entries: MenuEntry[] = options.map((value) => ({ type: 'item', label: label(value), checked: value === step, onSelect: () => ctx.dispatch({ type: 'set', key: 'grouping', value }) }))
  return <DropdownTool title={`价位合并：${label(step)}`} label={<>{label(step)}<span className="kc-caret" aria-hidden="true">▾</span></>} entries={entries} className="kc-tool-text" />
}
