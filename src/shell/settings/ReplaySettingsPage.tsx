// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { clearHistoryCache, historyCacheStatus } from '@katanaview/market/wire/remote'
import { type HistoryCacheStatus } from '@katanaview/market/wire/protocol'
import { serviceLink } from '../../connections/sources/service-sources'
import { Button } from '../../ui/Button'
import { bytesText } from '../connections/history-cache-view'
import { useServiceLink } from '../connections/LocalServiceStatus'
import type { SettingsPageProps } from './settings-types'
import { TradeArchiveSettings } from './TradeArchiveSettings'

// 「设置 › 回放」：本机服务存的历史（本地数据仓库，决策记录 0045，取代 0033 的块缓存）。K 线按品种存在本机服务的数据目录里，
// 图表与回放先读它、只向交易所要缺的部分，断网也能看已存的。这一页看占了多少、清空。仓库不自动淘汰，所以没有上限可设。
// 清空会删掉本地存的全部历史（不可恢复，再看要重新向交易所下载），所以要点两次：第一次按钮变成「确认清空」并出现「取消」。
// 数据在服务那边，没连上服务就只写原因。

export function ReplaySettingsPage({ show }: SettingsPageProps) {
  const { t } = useLingui()
  const link = useServiceLink()
  const up = link.status === 'up'
  const [status, setStatus] = useState<HistoryCacheStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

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

  const clear = () =>
    clearHistoryCache(serviceLink.link).then(
      (next) => {
        setStatus(next)
        setError(null)
      },
      (failure: unknown) => setError(failure instanceof Error ? failure.message : ''),
    )

  const persistent = status?.persistent ?? false
  const used = bytesText(status?.usedBytes ?? 0)
  const note = !up
    ? t`本机服务没连上：连上以后才能看和清空本地历史。`
    : error !== null
      ? error || t`本机服务没有回应`
      : !status
        ? t`正在读…`
        : !persistent
          ? t`本机服务没有数据目录，历史只放在内存里，重启就没了；清空不适用。`
          : t`已用 ${used}`
  return (
    <div className="kc-settings-rows">
      {show('cache') && (
        <>
          <div className="kc-alert-row">
            <span className="kc-alert-label">
              {t`本地历史数据`}
              <small>{t`图表与回放取过的 K 线存在本机，下次先读本地、只向交易所要缺的部分，断网也能看；K 线不会自动删除，逐笔按下面的天数与上限删旧的`}</small>
              <small role="status">{note}</small>
            </span>
            <span className="kc-alert-actions">
              {confirming && (
                <Button size="sm" onClick={() => setConfirming(false)}>
                  {t`取消`}
                </Button>
              )}
              <Button
                size="sm"
                variant="danger"
                disabled={!up || !persistent}
                aria-label={confirming ? t`确认清空本地历史` : t`清空本地历史`}
                onClick={() => {
                  if (!confirming) {
                    setConfirming(true)
                    return
                  }
                  setConfirming(false)
                  void clear()
                }}
              >
                {confirming ? t`确认清空` : t`清空本地历史`}
              </Button>
            </span>
          </div>
          {confirming && (
            <p className="kc-okx-note is-error" role="alert">
              {t`会删掉本机存的全部历史，不能恢复；之后再看要重新向交易所下载。再点一次「确认清空」才会执行。`}
            </p>
          )}
        </>
      )}
      {show('trades') && <TradeArchiveSettings up={up} />}
    </div>
  )
}
