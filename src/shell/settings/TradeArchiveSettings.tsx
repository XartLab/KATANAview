// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { setTradeArchive, tradeArchiveStatus } from '@katanaview/market/wire/remote'
import {
  TRADE_DAYS_MAX,
  type TradeArchiveInput,
  type TradeArchiveItem,
  type TradeArchiveStatus,
} from '@katanaview/market/wire/trade-archive'
import { serviceLink } from '../../connections/sources/service-sources'
import { sourceById } from '../../connections/sources/sources'
import { spanText } from '../../panels/kit/order/recorded-text'
import { formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { IconButton } from '../../ui/IconButton'
import { NumberInput } from '../../ui/NumberInput'
import { useNow } from '../../ui/use-now'
import { SearchSelect, type SearchOption } from '../../ui/SearchSelect'
import { bytesText } from '../connections/history-cache-view'

// 「设置 › 回放」里的逐笔成交存档（#1786）：录哪些永续、留几天、最多占多少，以及每个品种补到了哪儿、缺没缺、占多少。
// 录与补都在本机服务里做，这里只看和改设置；能录的只有 OKX 的正向永续（服务那边也校验）。

const GB = 1024 ** 3
/** 上限最多能填多少 GB：默认三个品种留满 89 天约 3 GB，留出多录十几个品种的余量。 */
const CAP_GB_MAX = 200
/** 页面开着时多久看一次进度。 */
const REFRESH_MS = 3_000

/** 能录的品种：OKX 正向永续（一张折多少个币是定数，unitOfMeasureQty 有值；反向的没有）。 */
async function recordable(): Promise<SearchOption[]> {
  const source = sourceById('service:okx')
  if (!source) return []
  const { instruments } = await source.directory()
  return instruments
    .filter((item) => item.product === 'perp' && item.unitOfMeasureQty !== undefined)
    .map((item) => ({ id: item.ref, text: item.symbol, keywords: [item.base, item.ref] }))
}

export function TradeArchiveSettings({ up }: { up: boolean }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const now = useNow(REFRESH_MS)
  const [status, setStatus] = useState<TradeArchiveStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [options, setOptions] = useState<readonly SearchOption[]>([])

  useEffect(() => {
    if (!up) return
    let live = true
    const read = () =>
      tradeArchiveStatus(serviceLink.link).then(
        (next) => {
          if (!live) return
          setStatus(next)
          setError(null)
        },
        (failure: unknown) => live && setError(failure instanceof Error ? failure.message : String(failure)),
      )
    void read()
    const timer = setInterval(() => void read(), REFRESH_MS)
    recordable().then(
      (found) => live && setOptions(found),
      () => {},
    )
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [up])

  const change = (input: TradeArchiveInput) =>
    setTradeArchive(serviceLink.link, input).then(
      (next) => {
        setStatus(next)
        setError(null)
      },
      (failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)),
    )

  const intro = t`本机服务开着就一直录选中的 OKX 永续的公开逐笔，断线、重启后自动补缺口；足迹图、CVD、成交量分布、All Prices、市场统计打开就有历史`
  if (!up || !status || !status.available || status.readOnly) {
    const why = !up
      ? t`本机服务没连上：连上以后才能看和改。`
      : error !== null
        ? error
        : !status
          ? t`正在读…`
          : status.available
            ? t`另一个本机服务正在录，到它那边改。`
            : t`本机服务没有数据目录，不录逐笔。`
    return (
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`逐笔成交存档`}
          <small>{intro}</small>
          <small role="status">{why}</small>
        </span>
      </div>
    )
  }

  const used = bytesText(status.usedBytes)
  const cap = bytesText(status.capBytes)
  const symbols = status.items.map((item) => item.symbol)
  const nameOf = (ref: string) => options.find((option) => option.id === ref)?.text ?? ref
  const progress = (item: TradeArchiveItem): string => {
    if (item.error) return t`出错，会自动重试：${item.error}`
    if (item.reached === null) return t`还没有收到成交`
    const parts = [
      item.filling
        ? t`已补到 ${spanText(now - item.reached)}前，还在往回补`
        : t`${formatMonthDayMinute(item.reached, zone)} 起都有`,
    ]
    const lost = item.gaps.filter((gap) => gap.lost).length
    if (lost > 0) parts.push(t`缺 ${lost} 段补不回来`)
    if (!item.recording) parts.push(t`现在没在收，等连上`)
    parts.push(bytesText(item.bytes))
    return parts.join(' · ')
  }

  return (
    <>
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`逐笔成交存档`}
          <small>{intro}</small>
          <small role="status">
            {t`已用 ${used}，上限 ${cap}；到了上限先删最旧的一天`}
            {status.error && ` · ${t`写不进磁盘：${status.error}`}`}
            {error && ` · ${error}`}
          </small>
        </span>
        <SearchSelect
          value={null}
          options={options.filter((option) => !symbols.includes(option.id))}
          onValue={(ref) => void change({ instruments: [...symbols, ref] })}
          label={t`加一个要录的永续`}
          placeholder={t`加品种…`}
          searchPlaceholder={t`搜代码`}
          empty={t`没有这个永续`}
          width={140}
        />
      </div>
      {status.items.map((item) => (
        <div className="kc-alert-row" key={item.symbol}>
          <span className="kc-alert-label">
            {nameOf(item.symbol)}
            <small>{progress(item)}</small>
          </span>
          <IconButton
            label={t`不再录 ${nameOf(item.symbol)}（存过的留到过期）`}
            onClick={() => void change({ instruments: symbols.filter((ref) => ref !== item.symbol) })}
          >
            <X size={14} />
          </IconButton>
        </div>
      ))}
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`逐笔留几天`}
          <small>{t`更早的整天删掉；调长了会在后台往回补`}</small>
        </span>
        <NumberInput
          size="sm"
          width={90}
          label={t`逐笔留几天`}
          unit={t`天`}
          min={1}
          max={TRADE_DAYS_MAX}
          value={status.days}
          onValue={(days) => void change({ days })}
        />
      </div>
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`逐笔最多占多少`}
          <small>{t`默认三个品种 30 天约 1 GB`}</small>
        </span>
        <NumberInput
          size="sm"
          width={90}
          label={t`逐笔最多占多少`}
          unit="GB"
          min={1}
          max={CAP_GB_MAX}
          value={Math.round(status.capBytes / GB)}
          onValue={(gb) => void change({ capBytes: gb * GB })}
        />
      </div>
    </>
  )
}
