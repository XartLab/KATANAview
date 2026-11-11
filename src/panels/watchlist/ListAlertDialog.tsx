// SPDX-License-Identifier: AGPL-3.0-only AND MIT
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { NumberInput } from '../../ui/NumberInput'
import { usePanelHost } from '../kit/host'
import type { PanelDialogProps } from '../kit/types'
import { watchlistName } from '../kit/watchlist-name'
import { DEFAULT_LIST_ALERT_PCT, MAX_LIST_ALERT_PCT, resolveWatchlist } from '../kit/watchlists'

// 列表名菜单里「在列表上添加提醒…」的小窗。TradingView 的 Add alert on the list 要登录才点得开，原版未登录看不到，版式与文案照 OpenTrader 的
// window/right-rail/AddAlertDialog.tsx（MIT，eee20f8，2026-11-11 读）：一个幅度框、默认 5%，已有告警时多一个「删除」。
// 改成我们的对话框与数字框，记在列表上（Watchlist.alert），经 host.watchlistAction 改。

export function ListAlertDialog({ ctx, open, onClose }: PanelDialogProps) {
  // 每次打开都重新开始（换 key 重建），框里是列表现有的幅度。
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession(session + 1)
  }
  if (!open) return null
  return <AlertForm key={session} ctx={ctx} onClose={onClose} />
}

function AlertForm({ ctx, onClose }: { ctx: PanelDialogProps['ctx']; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const list = resolveWatchlist(lists, ctx.settings.list)
  const name = watchlistName(list)
  const [pct, setPct] = useState(list.alert?.pct ?? DEFAULT_LIST_ALERT_PCT)
  const [error, setError] = useState('')
  const save = () => {
    const result = host.watchlistAction({ type: 'listAlert', list: list.id, pct })
    if (!result.ok) return setError(result.message ?? t`没设成`)
    onClose()
  }
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`列表提醒：${name}`}
      description={t`列表里任一品种当日涨跌幅的绝对值到了这个幅度，提醒一次；每个品种每天一次。`}
      width={420}
      footer={
        <>
          {list.alert && (
            <Button
              variant="danger"
              onClick={() => {
                host.watchlistAction({ type: 'listAlert', list: list.id, pct: null })
                onClose()
              }}
            >
              {t`删除`}
            </Button>
          )}
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" onClick={save}>
            {t`保存`}
          </Button>
        </>
      }
    >
      <div className="k-dlg-body">
        <p>{t`列表里任一品种当日涨跌幅的绝对值到了：`}</p>
        <NumberInput
          label={t`涨跌幅`}
          value={pct}
          unit="%"
          min={0.1}
          max={MAX_LIST_ALERT_PCT}
          step={0.5}
          onValue={(value) => {
            setPct(value)
            setError('')
          }}
        />
        <p className="kc-goto-message is-bad" role="alert">
          {error}
        </p>
      </div>
    </ConsoleDialog>
  )
}
