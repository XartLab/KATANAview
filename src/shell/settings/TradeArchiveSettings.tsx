// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { setTradeArchive, tradeArchiveStatus } from '@katanaview/market/wire/remote'
import {
  TRADE_DAYS_MAX,
  type TradeArchiveInput,
  type TradeArchiveItem,
  type TradeArchiveStatus,
} from '@katanaview/market/wire/trade-archive'
import { serviceLink } from '../../connections/sources/service-sources'
import { sourceById } from '../../connections/sources/sources'
import { translateText } from '../../i18n/translate-message'
import { spanText } from '../../panels/kit/order/recorded-text'
import { formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { NumberInput } from '../../ui/NumberInput'
import { Toggle } from '../../ui/Toggle'
import { useNow } from '../../ui/use-now'
import { SearchSelect, type SearchOption } from '../../ui/SearchSelect'
import { bytesText } from '../connections/history-cache-view'

// 「设置 › 回放」里的逐笔成交存档（#1786）：开没开、录哪些永续、留几天、最多占多少、往回补多深，以及每个品种补到了哪儿、缺没缺、占多少。
// 录与补都在本机服务里做，这里只看和改设置；能录的只有 OKX 的正向永续（服务那边也校验，录不了的把原因报回来）。
// 会删掉存过的改动，服务不直接做，先回「会删几天、多少」，这里问过用户再带确认重发。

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

/** 数字框：打完字按回车、离开框、或拖完松手才交出去。边打边生效的话，30 改 60 敲下「6」就先按 6 天删了。 */
function SettledNumber({
  value,
  onSettle,
  ...rest
}: {
  value: number
  onSettle: (value: number) => void
  label: string
  unit: string
  min: number
  max: number
}) {
  const [draft, setDraft] = useState<number | null>(null)
  const box = useRef<HTMLSpanElement>(null)
  const settle = () => {
    if (draft !== null && draft !== value) onSettle(draft)
    setDraft(null)
  }
  return (
    <span
      ref={box}
      onBlur={settle}
      onKeyDown={(event) => {
        if (event.key === 'Enter') settle()
        else if (event.key === 'Escape') setDraft(null)
      }}
      onPointerUp={() => {
        // 正在打字时在框里点一下不算改完。
        if (!box.current?.contains(document.activeElement)) settle()
      }}
    >
      <NumberInput size="sm" width={90} value={draft ?? value} onValueChange={setDraft} {...rest} />
    </span>
  )
}

/** 要确认的那一行在列表最下面，出来时滚到看得见的地方。 */
const reveal = (row: HTMLElement | null) => row?.scrollIntoView({ block: 'nearest' })

export function TradeArchiveSettings({ up }: { up: boolean }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const now = useNow(REFRESH_MS)
  const [status, setStatus] = useState<TradeArchiveStatus | null>(null)
  /** offline 是读不到现状，error 是刚才那次改动没成（下一次改动才清）。 */
  const [offline, setOffline] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [options, setOptions] = useState<readonly SearchOption[]>([])
  /** 会删掉存过的改动，等用户确认。 */
  const [asking, setAsking] = useState<{
    input: TradeArchiveInput
    days: number
    bytes: number
    token: string
  } | null>(null)

  useEffect(() => {
    if (!up) return
    let live = true
    const read = () =>
      tradeArchiveStatus(serviceLink.link).then(
        (next) => {
          if (!live) return
          setStatus(next)
          setOffline(null)
        },
        (failure: unknown) => live && setOffline(failure instanceof Error ? failure.message : String(failure)),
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

  const change = (input: TradeArchiveInput) => {
    setAsking(null)
    return setTradeArchive(serviceLink.link, input).then(
      (next) => {
        setStatus(next)
        setError(next.available && next.refused ? translateText(next.refused) : null)
        if (next.available && next.confirm) setAsking({ input, ...next.confirm })
      },
      (failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)),
    )
  }

  const intro = t`本机服务开着就一直录选中的 OKX 永续的公开逐笔，断线、重启后自动补缺口；足迹图、CVD、成交量分布、All Prices、市场统计打开就有历史`
  if (!up || !status || !status.available || status.readOnly) {
    const why = !up
      ? t`本机服务没连上：连上以后才能看和改。`
      : !status
        ? (offline ?? t`正在读…`)
        : status.available && status.lockProblem === 'no_hard_links'
          ? t`不录逐笔：数据目录所在的磁盘不支持硬链接（如 exFAT），换到 NTFS、ext4、APFS 的磁盘才能存。`
          : status.available && status.lockProblem === 'lock_failed'
            ? t`不录逐笔：写入锁建不了，每隔一会儿自动再试，拿到就接着录；原因见本机服务的日志。`
            : status.available
              ? t`另一个本机服务正在录，到它那边改；它退出后这里会接着录。`
              : t`本机服务没有数据目录，不录逐笔。`
    return (
      <div className="kc-alert-row kc-trade-row">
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
    const size = bytesText(item.bytes)
    if (!status.enabled) return size
    if (item.error) {
      const why = translateText(item.error)
      return item.recording ? t`往回补出错，会自动重试：${why}` : t`没在录：${why}`
    }
    if (item.reached === null) return t`还没有收到成交`
    const parts = [
      item.filling
        ? t`已补到 ${spanText(now - item.reached)}前，还在往回补`
        : t`${formatMonthDayMinute(item.reached, zone)} 起都有`,
    ]
    const lost = item.gaps.filter((gap) => gap.lost).length
    if (lost > 0) parts.push(t`${plural(lost, { other: '中间缺 # 段' })}`)
    if (!item.recording) parts.push(t`现在没在收，等连上`)
    parts.push(size)
    return parts.join(' · ')
  }
  const all = status.backfill === 'all'
  const { days } = status

  return (
    <>
      <div className="kc-alert-row kc-trade-row">
        <span className="kc-alert-label">
          {t`逐笔成交存档`}
          <small>{intro}</small>
          <small>{t`默认开着，录 BTC、ETH、SOL 三个 USDT 永续，一天约占 32 MB`}</small>
          <small role="status">
            {t`已用 ${used}，上限 ${cap}；到了上限先删最旧的一天`}
            {status.error && ` · ${t`没存进去，先留在内存里，会自动重试：${status.error}`}`}
          </small>
        </span>
        <Toggle checked={status.enabled} label={t`录逐笔成交`} onChange={(enabled) => void change({ enabled })} />
      </div>
      {(error ?? offline) !== null && (
        <p className="kc-okx-note is-error" role="alert">
          {error ?? offline}
        </p>
      )}
      {status.items.map((item) => (
        <div className="kc-alert-row kc-trade-row" key={item.symbol}>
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
      <div className="kc-alert-row kc-trade-row">
        <span className="kc-alert-label">
          {t`加一个要录的永续`}
          <small>{t`只能录 OKX 的正向永续`}</small>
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
      <div className="kc-alert-row kc-trade-row">
        <span className="kc-alert-label">
          {t`往回补`}
          <small>
            {all
              ? t`补满保留的 ${days} 天`
              : t`只补最近 3 天，三个默认品种约下载 0.7 GB、要 11 小时；新录的照样留满 ${days} 天`}
          </small>
          <small>{t`补满 30 天约下载 9 GB、要五天半，服务开着才补，关了下次接着补`}</small>
        </span>
        <Button size="sm" onClick={() => void change({ backfill: all ? 'recent' : 'all' })}>
          {all ? t`只补最近 3 天` : t`往回补满`}
        </Button>
      </div>
      <div className="kc-alert-row kc-trade-row">
        <span className="kc-alert-label">
          {t`逐笔留几天`}
          <small>{t`更早的整天删掉`}</small>
        </span>
        <SettledNumber
          label={t`逐笔留几天`}
          unit={t`天`}
          min={1}
          max={TRADE_DAYS_MAX}
          value={asking?.input.days ?? days}
          onSettle={(next) => void change({ days: next })}
        />
      </div>
      <div className="kc-alert-row kc-trade-row">
        <span className="kc-alert-label">
          {t`逐笔最多占多少`}
          <small>{t`默认三个品种 30 天约 1 GB`}</small>
        </span>
        <SettledNumber
          label={t`逐笔最多占多少`}
          unit="GB"
          min={1}
          max={CAP_GB_MAX}
          value={Math.round((asking?.input.capBytes ?? status.capBytes) / GB)}
          onSettle={(gb) => void change({ capBytes: gb * GB })}
        />
      </div>
      {asking && (
        <div className="kc-alert-row kc-trade-row" ref={reveal}>
          <p className="kc-okx-note is-error" role="alert">
            {t`${plural(asking.days, { other: '这样改会删掉最早 # 天的逐笔' })}，共 ${bytesText(asking.bytes)}。确认了才改。`}
          </p>
          <span className="kc-alert-actions">
            <Button size="sm" onClick={() => setAsking(null)}>
              {t`取消`}
            </Button>
            <Button size="sm" variant="danger" onClick={() => void change({ ...asking.input, confirm: asking.token })}>
              {t`确认删除`}
            </Button>
          </span>
        </div>
      )}
    </>
  )
}
