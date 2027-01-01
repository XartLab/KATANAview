// SPDX-License-Identifier: AGPL-3.0-only
import { translateText } from '../../i18n/translate-message'
import { openSourceIds } from '../../connections/connect/connection'
import { useLingui } from '@lingui/react/macro'
import { venueById } from '@katanaview/market/catalog'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { useDirectory } from '../../connections/sources/data-sources'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Select } from '../../ui/Select'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import {
  CN_VENUE_PILLS,
  encodeHot,
  HOT_MARKETS,
  hotListsOf,
  parseHot,
  type HotListId,
  type HotMarket,
} from './hot-lists'

// 热门榜对话框（#464，照 TradingView 自选表的「热门榜」，#305 ②）：市场下拉、交易所药丸、榜单。
// 选好点「打开」，榜单在这个自选面板里显示成只读的列表（HotListBody）。A 股的榜单比加密多换手榜、涨停榜。
// 交易所药丸一个都不选是全部；加密的药丸是已连数据源的品种目录里有的交易所。

type Draft = { market: HotMarket; list: HotListId; venues: string[] }

export function HotListsDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  // 每次打开都重新挂载：选择从面板现在的设置起。
  return open ? <HotListsPicker ctx={ctx} onClose={onClose} /> : null
}

function HotListsPicker({ ctx, onClose }: { ctx: PanelContext; onClose: () => void }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  const [draft, setDraft] = useState<Draft>(
    () => parseHot(ctx.settings.hot, ctx.settings.hotVenues) ?? { market: 'cn', list: 'gain', venues: [] },
  )
  const set = (patch: Partial<Draft>) => setDraft((state) => ({ ...state, ...patch }))

  const lists = hotListsOf(draft.market)
  const pills: (readonly [string, string])[] =
    draft.market === 'cn'
      ? CN_VENUE_PILLS.map(([id, name]) => [id, i18n._(name)] as const)
      : [
          ...new Set(
            (directory?.instruments ?? []).filter((item) => item.category === 'crypto').map((item) => item.venue),
          ),
        ]
          .sort()
          .map((id) => [id, translateText(venueById(id)?.name ?? id)] as const)
  const setMarket = (market: HotMarket) => {
    // 换市场时：榜单不在新市场里就回到涨幅榜；交易所药丸清掉（两个市场的交易所不一样）。
    const keep = hotListsOf(market).some((item) => item.id === draft.list)
    set({ market, list: keep ? draft.list : 'gain', venues: [] })
  }
  const togglePill = (id: string) =>
    set({ venues: draft.venues.includes(id) ? draft.venues.filter((item) => item !== id) : [...draft.venues, id] })
  const apply = () => {
    ctx.dispatch({ type: 'set', key: 'hot', value: encodeHot(draft) })
    ctx.dispatch({ type: 'set', key: 'hotVenues', value: draft.venues.join(',') })
    onClose()
  }

  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`热门榜`}
      description={t`选一个市场和榜单，在这个自选面板里显示成只读的列表，跟着数据刷新`}
      width={460}
      height={640}
      className="kc-hot-dialog"
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" onClick={apply}>
            {t`打开`}
          </Button>
        </>
      }
    >
      <div className="kc-hot">
        <div className="kc-hot-row">
          <span className="k-label">{t`市场`}</span>
          <Select
            value={draft.market}
            label={t`市场`}
            width={160}
            options={HOT_MARKETS.map(([id, name]) => [id, i18n._(name)] as const)}
            onValue={(value) => setMarket(value as HotMarket)}
          />
        </div>
        <div className="kc-hot-row is-top">
          <span className="k-label">{t`交易所`}</span>
          <div className="kc-hot-col">
            <div className="kc-hot-pills" role="group" aria-label={t`交易所`}>
              {pills.length === 0 && <small>{t`数据源还没给出交易所`}</small>}
              {pills.map(([id, name]) => (
                <Button
                  variant="ghost"
                  size="sm"
                  key={id}
                  className="kc-hot-pill"
                  aria-pressed={draft.venues.includes(id)}
                  onClick={() => togglePill(id)}
                >
                  {name}
                </Button>
              ))}
            </div>
            <small className="kc-hot-hint">{t`一个都不选是全部`}</small>
          </div>
        </div>
        <span className="k-label">{t`榜单`}</span>
        <div className="kc-tm-list" role="radiogroup" aria-label={t`榜单`}>
          {lists.map((item) => {
            const on = item.id === draft.list
            return (
              <div key={item.id} className={`kc-tm-row${on ? ' is-current' : ''}`}>
                <Button
                  variant="ghost"
                  role="radio"
                  aria-checked={on}
                  className="kc-tm-main"
                  onClick={() => set({ list: item.id })}
                >
                  <b>{i18n._(item.name)}</b>
                </Button>
              </div>
            )
          })}
        </div>
      </div>
    </ConsoleDialog>
  )
}
