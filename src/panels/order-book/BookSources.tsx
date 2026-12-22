// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Checkbox } from '../../ui/Checkbox'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import type { PanelContext } from '../kit/types'
import { useBookVenues } from './use-book-venues'

export function BookSources({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  const { selected, missing, options } = useBookVenues(resolved, String(ctx.settings.extraVenues ?? ''), true)
  const toggle = (venue: string, on: boolean) => {
    const ids = on ? [...selected, venue] : selected.filter((id) => id !== venue)
    ctx.dispatch({ type: 'set', key: 'extraVenues', value: ids.join(',') })
  }
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {resolved.state === 'ready' && (
        <Checkbox checked disabled onChange={() => {}}>
          {resolved.instrument.venue} · {t`当前交易所`}
        </Checkbox>
      )}
      {[...options.keys(), ...missing].map((id) => (
        <Checkbox key={id} checked={selected.includes(id)} onChange={(checked) => toggle(id, checked)}>
          {id} · {options.get(id)?.symbol ?? t`无法聚合，可取消选择`}
        </Checkbox>
      ))}
      {!options.size && <small>{t`没有已连接且盘口和成交数量可合并的其他交易所`}</small>}
      {!!selected.length && <small>{t`聚合盘口仅供观察，Delta 从实时数据开始累计`}</small>}
    </div>
  )
}
