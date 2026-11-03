// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
import { exportTradesCsv } from '../../ledger/csv'
import { filterBy, type Account, type InstrumentSpec, type Trade } from '@katanaview/ledger'
import { zonedClock } from '../../time/clock'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { downloadText } from '../kit/download'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { exportFileName, filterOf } from '../ledger-tables/journal-view'

// 导出 CSV：用台账已有的成交导出（ledger/csv.ts 的 exportTradesCsv，KATANA 自家格式，时间是 UTC，能原样导回台账），
// 导出的是当前过滤条件下的成交（时段、账户、来源、成交精度、品种、剧本）。ATAS 的统计页能导出 Excel（对齐表 8.30）；这里是 CSV，Excel 能直接打开。

export function ExportDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const version = useSelector(host.ledger.store, (state) => state.version)
  const [now] = useState(() => Date.now())
  const filter = filterOf(ctx.settings)
  const clock = zonedClock(useDisplayZone())
  const trades = useMemo(
    () => {
      const accounts = new Map((host.ledger.queryAll({ kind: 'accounts' }) as Account[]).map((a) => [a.id, a]))
      return filterBy(
        host.ledger.queryAll({ kind: 'trades' }) as Trade[],
        (t) => ({
          time: t.time,
          accountId: t.accountId,
          accountSource: accounts.get(t.accountId)?.source,
          estimated: accounts.get(t.accountId)?.replay?.fidelity === 'bar',
          instrument: t.instrument,
          playbookId: t.playbookId,
        }),
        filter,
        now,
        clock,
      )
    },
    // 台账变了（version）或过滤条件变了才重新算
    // oxlint-disable-next-line react/exhaustive-deps
    [
      host.ledger,
      version,
      now,
      clock,
      filter.period,
      filter.from,
      filter.to,
      filter.account,
      filter.source,
      filter.instrument,
      filter.playbook,
      filter.fills,
    ],
  )
  const download = () => {
    const accounts = new Map((host.ledger.queryAll({ kind: 'accounts' }) as Account[]).map((a) => [a.id, a.name]))
    const specs = new Map((host.ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).map((s) => [s.ref, s]))
    const csv = exportTradesCsv(trades, {
      accountName: (id) => accounts.get(id) ?? id,
      spec: (instrument) => specs.get(instrument),
    })
    // exportTradesCsv 自己带了 BOM，downloadText 对 CSV 也会补一个：去掉一个，免得文件开头有两个
    downloadText(csv.replace(/^﻿/, ''), exportFileName(Date.now()))
    onClose()
  }
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`导出成交 CSV`}
      description={t`把当前过滤条件下的成交导出成 CSV 文件。`}
      width={440}
      footer={
        <>
          <span className="k-spacer" />
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" disabled={trades.length === 0} onClick={download}>
            {t`下载`}
          </Button>
        </>
      }
    >
      <div className="k-dlg-body kc-jr-form">
        <p>
          {t`当前过滤条件下有`} <strong>{trades.length}</strong> {t`笔成交。`}
        </p>
        <p className="kc-jr-form-note">
          {t`导出的是台账里的成交（不是上面的统计）：KATANA 自家的 CSV 格式，时间是 UTC，手续费、备注、剧本都在，能原样导回台账。Excel 可以直接打开。`}
        </p>
      </div>
    </ConsoleDialog>
  )
}
