// SPDX-License-Identifier: AGPL-3.0-only
import { tableCsv } from '@katana-ui/react/blocks'
import { i18n } from '@lingui/core'
import { t } from '@lingui/core/macro'
import { dec, type Account, type InstrumentSpec, type Ledger, type PositionRow } from '@katanaview/ledger'
import { SOURCE_NAMES } from '../ledger-tables/ledger-view'
import { qtyUnit } from '../ledger-tables/trades-ask'

type PositionReport = {
  account: Account
  entries: PositionRow[]
  instruments: ReadonlyMap<string, InstrumentSpec>
}

/** Talos Treasury & Settlement（2026-12-30 读公开页）：仓位报表导出。
 * 这里严格读取本机由生效成交推导的当前台账持仓，独立于界面视角、分组和条数。
 * 交易所分仓快照（含已同步）、行情估值、在途订单和已经平仓的历史不属于本报告。
 */
export function readPositionReport(ledger: Ledger, account: Account): PositionReport {
  const positions = ledger.queryAll({ kind: 'positions', account: account.id }) as PositionRow[]
  return {
    account,
    entries: positions.filter((row) => !dec(row.qty).isZero()),
    instruments: new Map((ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).map((s) => [s.ref, s])),
  }
}

export function positionReportCsv({ account, entries, instruments }: PositionReport): string {
  return tableCsv(
    [
      t`账户`,
      t`账户编号`,
      t`账户来源`,
      t`账户已归档`,
      t`台账可能过期`,
      t`与交易所不符`,
      t`场所分仓快照未纳入`,
      t`品种`,
      t`记账方向`,
      t`台账持仓数量（多正空负）`,
      t`数量单位`,
      t`开仓均价`,
      t`价格币种`,
    ],
    entries.map((row) => {
      const spec = instruments.get(row.instrument)
      // 币本位反向合约面值是计价币（ledger InstrumentSpec），不是基础币。
      const unit =
        spec?.kind === 'stock'
          ? t`股`
          : spec?.kind === 'inverse'
            ? t`张（每张 ${spec.contractSize} ${spec.quote}）`
            : (qtyUnit(spec) ?? '')
      return [
        account.name,
        account.id,
        i18n._(SOURCE_NAMES[account.source]),
        account.archivedAt !== null ? t`是` : '',
        account.venue?.link === 'disconnected' ? t`是` : '',
        account.venue?.mismatch.some((item) => item.instrument === row.instrument) ? t`是` : '',
        account.venue?.positions !== undefined ? t`是` : '',
        row.instrument,
        row.leg === 'long' ? t`多头` : row.leg === 'short' ? t`空头` : t`净持仓`,
        row.qty,
        unit,
        row.avgPrice ?? '',
        spec?.quote ?? '',
      ]
    }),
  )
}
