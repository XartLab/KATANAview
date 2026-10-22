// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import {
  clearHistoryCache,
  historyCacheStatus,
  setHistoryCacheCap,
  type HistoryCacheStatus,
} from '@katanaview/market/wire'
import { serviceLink } from '../connections/service-sources'
import { Button } from '../ui/Button'
import { NumberInput } from '../ui/NumberInput'
import { bytesText, capToGb, CAP_MAX_GB, CAP_MIN_GB, gbToCap } from './history-cache-view'
import { useServiceLink } from './LocalServiceStatus'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 回放」：回放历史的块缓存（决策记录 0033 的后续，#394）。回放取过的交易所历史按块存在本机服务的数据目录里，
// 这一页看占了多少、改上限（默认 2 GB，改小了服务当场淘汰最久没读的）、清空。照 TradingView / ATAS 都没有这一项（它们的历史在自家服务器），
// 做法照浏览器与 IDE 的「缓存大小 + 清除缓存」：数字和按钮，改了就生效。数据在服务那边，没连上服务就只写原因。
// 改上限防抖 600ms 再发（数字框拖动、连按箭头时不连发）。

const SAVE_DELAY_MS = 600

export function ReplaySettingsPage({ show }: SettingsPageProps) {
  const { t } = useLingui()
  const link = useServiceLink()
  const up = link.status === 'up'
  const [status, setStatus] = useState<HistoryCacheStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    if (!up) return
    let live = true
    historyCacheStatus(serviceLink.link).then(
      (next) => live && setStatus(next),
      (failure: unknown) => live && setError(failure instanceof Error ? failure.message : ''),
    )
    return () => {
      live = false
    }
  }, [up])
  useEffect(() => () => clearTimeout(timer.current), [])

  const run = (call: Promise<HistoryCacheStatus>) =>
    call.then(
      (next) => {
        setStatus(next)
        setError(null)
      },
      (failure: unknown) => setError(failure instanceof Error ? failure.message : ''),
    )
  const changeCap = (gb: number) => {
    setDraft(gb)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      setDraft(null)
      void run(setHistoryCacheCap(serviceLink.link, gbToCap(gb)))
    }, SAVE_DELAY_MS)
  }

  if (!show('cache')) return null
  const persistent = status?.persistent ?? false
  const used = bytesText(status?.usedBytes ?? 0)
  const cap = bytesText(status?.capBytes ?? 0)
  const note = !up
    ? t`本机服务没连上：连上以后才能看和改历史缓存。`
    : error !== null
      ? error || t`本机服务没有回应`
      : !status
        ? t`正在读…`
        : !persistent
          ? t`本机服务没有数据目录，历史只缓存在内存里，重启就没了；上限与清空不适用。`
          : t`已用 ${used} / ${cap}`
  return (
    <div className="kc-settings-rows">
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`历史缓存上限`}
          <small>{t`回放取过的交易所历史存在本机，同一段第二次回放不再向交易所要；超了按最近读取淘汰最久没读的`}</small>
        </span>
        <NumberInput
          label={t`历史缓存上限`}
          value={draft ?? (status && persistent ? capToGb(status.capBytes) : 2)}
          min={CAP_MIN_GB}
          max={CAP_MAX_GB}
          step={1}
          unit="GB"
          width={140}
          onValue={changeCap}
        />
      </div>
      <div className="kc-alert-row">
        <span className="kc-alert-label">
          {t`占用`}
          <small role="status">{note}</small>
        </span>
        <Button size="sm" disabled={!up || !persistent} onClick={() => void run(clearHistoryCache(serviceLink.link))}>
          {t`清空历史缓存`}
        </Button>
      </div>
    </div>
  )
}
