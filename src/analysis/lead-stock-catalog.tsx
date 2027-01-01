// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useLingui } from '@lingui/react/macro'
import { z } from 'zod'
import { useBoardStock } from './adapters/board-focus'
import { StockLead } from './adapters/StockLead'
import { formatValue } from './format'
import type { AnalysisEnv } from './functions'
import { dayOf } from './ladder-replay-model'
import { tableData } from './table-rows'

// 「龙虎榜」一格的主角（LeadStock）的目录登记：rows 绑 cn.dragonTigerStocks。
// 人在看板上选中的那只；没选，或选的不在榜上，就是净买入最多的那只。
// 属性不写说明：内置工具用的，同 LadderReplay。

const LeadStockApi = {
  name: 'LeadStock',
  schema: z.object({ rows: DynamicValueSchema }).strict(),
} satisfies ComponentApi

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

export function createLeadStockComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(LeadStockApi, ({ props }) => {
      const { t } = useLingui()
      const selected = useBoardStock()
      const { rows } = tableData(props.rows)
      const asOf = (props.rows as { asOf?: unknown } | null | undefined)?.asOf
      const lead =
        rows.find((row) => row.symbol === selected) ??
        rows.reduce<(typeof rows)[number] | undefined>(
          (best, row) => (best && num(best.netBuyAmount) >= num(row.netBuyAmount) ? best : row),
          undefined,
        )
      if (!lead) return null
      const code = text(lead.symbol)
      const net = num(lead.netBuyAmount)
      const streak = lead.sealed === true ? Math.max(1, num(lead.streak)) : 0
      const seats = num(lead.institutionSeats)
      return (
        <StockLead
          code={code}
          name={text(lead.name) || code}
          badge={formatValue(net, 'cnAmount', { signed: true }).text}
          tone={net > 0 ? 'up' : net < 0 ? 'down' : undefined}
          say={[
            net < 0 ? t`净卖出` : t`净买入`,
            streak > 1 ? t`${streak} 连板` : streak === 1 ? t`首板` : '',
            seats > 0 ? t`机构 ${seats} 席` : '',
            text(lead.theme),
          ]
            .filter(Boolean)
            .join(' · ')}
          boards={streak}
          day={typeof asOf === 'number' ? dayOf(asOf) : null}
          source={env.source(code)}
        />
      )
    }),
  ]
}
