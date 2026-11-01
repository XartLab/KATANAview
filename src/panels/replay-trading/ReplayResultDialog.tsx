// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import {
  formatAvgPrice,
  formatQty,
  placesFor,
  dec,
  buildReplayReport,
  type Ledger,
  type Account,
  type InstrumentSpec,
  type Trip,
} from '@katanaview/ledger'
import type { ExecutionClient } from '../../execution/client'
import { zonedClock } from '../../time/clock'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { ConfirmButton } from '../ledger-tables/ConfirmButton'
import { formatDateTimeOrDash } from '../ledger-tables/journal-view'
import type { DisplayZone } from '../../time/zone'
import { instrumentCode } from '../ledger-tables/ledger-view'
import { EstimateBadge } from '../kit/EstimateBadge'
import { ReportCards } from './ReportCards'
import { resultCards } from './replay-trading-view'
import '../../styles/journal.css'
import '../../styles/replay-trading.css'

// 回放交易的结果弹窗（#253）：退出回放或跳回实时时，只要这次交易过就弹出（Gateway 的 store.ended 决定）。
// 数字跟回放交易面板、交易日志是同一套统计（ledger/replay-report.ts）。
// 「在交易日志里打开」把交易日志过滤成只看这个账户；「删除这次记录」连账户带成交一起删（要点两下确认）。
// 退出回放留着的会话还能继续（resumable），跳回实时的就结束了。弹窗挂在外壳里；它只靠传进来的 Gateway、台账，所以浏览器测试台也能挂。

export function ReplayResultDialog({
  execution,
  ledger,
  onOpenJournal,
  zoneFor,
}: {
  execution: ExecutionClient
  ledger: Ledger
  onOpenJournal: (accountId: string) => void
  /** 这个品种的时刻写哪个时区（照这张图的时区，replay-zone.ts）。 */
  zoneFor: (instrument: string | null) => DisplayZone
}) {
  const { t } = useLingui()
  const ended = useSelector(execution.store, (state) => state.ended)
  useSelector(ledger.store, (state) => state.version)
  const account = ended
    ? ((ledger.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.id === ended.accountId) ?? null)
    : null
  const zone = zoneFor(account?.replay?.instrument ?? null)
  const report = account
    ? buildReplayReport(
        account,
        ledger.queryAll({ kind: 'trips', account: account.id }) as Trip[],
        ledger.journalRows(),
        { clock: zonedClock(zone) },
      )
    : null
  const close = () => void execution.dismissEnded()
  const open = ended !== null && account !== null && report !== null
  const held = account ? execution.positions(account.id).filter((position) => !dec(position.qty).isZero()) : []
  // 弹窗只靠传进来的台账，品种的位数取台账里的规格（价格取最小价位，数量取步长）
  const specs = held.length > 0 ? (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]) : []
  const heldText = (position: (typeof held)[number]) => {
    const places = placesFor(specs.find((spec) => spec.ref === position.instrument))
    const side = dec(position.qty).gt(0) ? t`多` : t`空`
    return `${side} ${formatQty(dec(position.qty).abs().toFixed(), places.qty)} @ ${position.avgPrice === null ? '—' : formatAvgPrice(position.avgPrice, places.price)}`
  }
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 列表的分隔符（顿号式的逗号），不是文案
  const heldList = held.map(heldText).join('，')
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
      title={t`回放交易结果`}
      meta={account?.name}
      width={640}
      description={t`这次回放交易的成交结果；可以在交易日志里打开，或删掉这次记录。`}
      className="kc-rt-dialog"
      footer={
        <>
          <ConfirmButton
            label={t`删除这次记录`}
            confirmLabel={t`确认删除？`}
            onConfirm={() => {
              if (account) void execution.deleteReplayRecord(account.id)
              close()
            }}
          />
          <Button
            onClick={() => {
              if (account) onOpenJournal(account.id)
              close()
            }}
          >
            {t`在交易日志里打开`}
          </Button>
          <Button variant="primary" onClick={close}>
            {t`关闭`}
          </Button>
        </>
      }
    >
      {report && ended && (
        <div className="k-dlg-body kc-rt-result">
          <p>
            {ended.resumable
              ? t`你退出了回放。这次回放交易还留着：下次继续回放时，账户和挂单会接回来。`
              : t`这次回放交易已经结束，挂单已撤。`}
          </p>
          <p>
            {t`${instrumentCode(report.meta.instrument)} · 起点 ${formatDateTimeOrDash(report.meta.start, zone)} · 回放到 ${formatDateTimeOrDash(report.meta.endedAt ?? report.meta.lastTime, zone)} · ${plural(report.stats.all.trades, { other: '# 笔平仓' })}`}
            {report.meta.fidelity === 'bar' && (
              <>
                {' '}
                <EstimateBadge />
              </>
            )}
          </p>
          <ReportCards cards={resultCards(report)} />
          {held.length > 0 && (
            <p className="kc-rt-open">
              {t`还有没平的仓位：`}
              {heldList}
              {t`；浮动盈亏没有算进上面的数。`}
            </p>
          )}
        </div>
      )}
    </ConsoleDialog>
  )
}
