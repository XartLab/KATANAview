// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { useSelector } from '@tanstack/react-store'
import { pricePrecision } from '@katanaview/market/rules'
import { openSourceIds } from '../../connections/connect/connection'
import { useDirectory } from '../../connections/sources/data-sources'
import { usePanelHost } from '../kit/host'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { selectWatchlistSymbol } from './watchlist-actions'
import { HotListTable } from './HotListTable'
import { CN_VENUE_PILLS, hotListById, HOT_MARKETS, rankHot, type HotSelection } from './hot-lists'
import { useHotData } from './use-hot-data'

// 自选面板里的热门榜（#464）：选了榜单时代替自选列表的主体。只读，跟着数据刷新（A 股按数据集的刷新间隔，加密跟着实时行情）；
// 上面一条写是哪个榜、哪几个交易所、数据是哪一刻的，带「换榜单…」和「回到自选」。数据取不到、榜单要的列数据源没给时写原因，不放假数据。

export function HotListBody({ ctx, selection }: { ctx: PanelContext; selection: HotSelection }) {
  const { t, i18n } = useLingui()
  useDisplayZone()
  const [error, setError] = useState<string | null>(null)
  const data = useHotData(selection)
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  // 价格小数位按品种目录走同一个 pricePrecision（ETF 3 位、股票 2 位）；目录里还没有的 A 股按股票 2 位，加密按有效数字。
  const precisionOf = (ref: string) => {
    const instrument = directory?.byRef.get(ref)
    return instrument ? pricePrecision(instrument) : selection.market === 'cn' ? 2 : null
  }
  const def = hotListById(selection.list)
  const listName = def ? i18n._(def.name) : selection.list
  const ranked = useMemo(
    () => (data.status === 'ready' ? rankHot(selection.list, data.rows, { venues: selection.venues }) : null),
    [data, selection.list, selection.venues],
  )
  const marketName = i18n._(HOT_MARKETS.find(([id]) => id === selection.market)?.[1] ?? { id: selection.market })
  const venues =
    selection.market === 'cn' && selection.venues.length > 0
      ? CN_VENUE_PILLS.filter(([id]) => selection.venues.includes(id))
          .map(([, name]) => i18n._(name))
          .join(t`、`)
      : null
  const connect = <Button onClick={() => ctx.openDialog({ type: 'connections' })}>{t`连接…`}</Button>

  let content
  if (data.status === 'loading') {
    content = <PanelState title={t`正在取「${listName}」…`} />
  } else if (data.status === 'no-connection') {
    content = (
      <PanelState title={t`没连数据源`} actions={connect}>
        <p>{t`热门榜用已连接的数据源。在连接窗里打开一个。`}</p>
      </PanelState>
    )
  } else if (data.status === 'no-provider') {
    const name = data.name ?? data.dataset
    content = (
      <PanelState title={t`没有连接提供「${name}」`} actions={connect}>
        <p>
          {data.source
            ? t`这个榜要的数据集 ${data.dataset} 由「${data.source}」提供，在连接窗里打开它。`
            : t`本机服务的连接里没有数据集 ${data.dataset}。`}
        </p>
      </PanelState>
    )
  } else if (data.status === 'error') {
    content = (
      <PanelState title={t`「${listName}」取不到`}>
        <p>{data.reason}</p>
      </PanelState>
    )
  } else if (ranked?.missing) {
    content = (
      <PanelState title={t`「${listName}」做不出来`}>
        <p>{ranked.missing}</p>
      </PanelState>
    )
  } else if (ranked && ranked.rows.length === 0) {
    content = (
      <PanelState title={t`「${listName}」现在没有品种`}>
        <p>
          {data.status === 'ready' && data.rows.length === 0
            ? t`数据源回的表是空的。`
            : t`符合条件的品种一个也没有。换个交易所试试，或者等行情动起来。`}
        </p>
      </PanelState>
    )
  } else if (ranked) {
    const first = ranked.rows.find((item) => item.metric)?.metric
    content = (
      <HotListTable
        ctx={ctx}
        rows={ranked.rows}
        metricLabel={first ? i18n._(first.label) : listName}
        precisionOf={precisionOf}
        listName={listName}
        onOpen={(symbol) => setError(selectWatchlistSymbol(ctx, symbol))}
      />
    )
  }

  const asOf = data.status === 'ready' ? data.asOf : null
  return (
    <div className="kc-wl">
      <div className="kc-hot-bar">
        <span className="kc-hot-title" title={`${marketName}${venues ? ` · ${venues}` : ''}`}>
          <b>{listName}</b>
          <small>
            {marketName}
            {venues ? ` · ${venues}` : ''}
          </small>
        </span>
        <span className="kc-hot-actions">
          <Button size="sm" onClick={() => ctx.openPanelDialog('hot')}>
            {t`换榜单…`}
          </Button>
          <Button size="sm" onClick={() => ctx.dispatch({ type: 'set', key: 'hot', value: '' })}>
            {t`回到自选`}
          </Button>
        </span>
      </div>
      <div className="kc-wl-body">{content}</div>
      <p className="kc-wl-message is-bad" role="status">
        {error}
      </p>
      {ctx.instance.group === null && ranked && ranked.rows.length > 0 && (
        <p className="kc-wl-note is-foot">
          {t`没联动：给自选和图表选同一个联动组（左上角的圆点），点一行就在那张图上打开。`}
        </p>
      )}
      {asOf !== null && <p className="kc-wl-note is-foot">{t`数据时间 ${formatTime(asOf)}（只读，跟着数据刷新）`}</p>}
    </div>
  )
}
