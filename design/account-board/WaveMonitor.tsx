// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// Copyright (c) 2026 Curry，见 LICENSE-katanaui。仅供设计白板，操作只改本地状态。
// 运行中心用法来自 XartLab/KatanaUI v0.8.0 packages/react/gallery/usage/SystemMonitorUsage.tsx（MIT，2026-12-23 读取）。
import { useState } from 'react'
import { Switch, Tabs, TabsContent, TabsList, TabsTrigger } from '@katana-ui/react'
import {
  DataGrid,
  SystemMonitor,
  type GridColumn,
  type MonitorStrategy,
  type StrategyAction,
} from '@katana-ui/react/blocks'
import { BOOK_ASKS, BOOK_BIDS } from './gallery/patterns/order-to-confirmation'
import {
  MON_LINKS,
  MON_STRATEGIES,
  MON_EVENTS,
  MON_KINDS,
  MON_NOW,
  MON_LABELS,
  MON_METRICS,
} from './gallery/usage/SystemMonitorUsage'

function Monitor() {
  const [strategies, setStrategies] = useState(MON_STRATEGIES)
  const act = (strategy: MonitorStrategy, action: StrategyAction) => {
    const status = action === 'pause' ? 'paused' : action === 'stop' ? 'stopped' : 'running'
    setStrategies((rows) => rows.map((row) => (row.id === strategy.id ? { ...row, status, error: undefined } : row)))
  }
  return (
    <SystemMonitor
      links={MON_LINKS}
      strategies={strategies}
      metrics={MON_METRICS}
      events={MON_EVENTS}
      eventKinds={MON_KINDS}
      now={MON_NOW}
      labels={MON_LABELS}
      quotaWarnAt={0.9}
      onStrategyAction={act}
      onEmergencyStop={() =>
        setStrategies((rows) => rows.map((row) => ({ ...row, status: 'stopped', error: undefined })))
      }
    />
  )
}

// 提醒分类来自 src/panels/alerts/AlertsBody.tsx 和 kit/alerts/tape-alerts.ts（2026-12-23 读取）。
// 阈值只为白板演示，取同版本 Gallery 的 order-to-confirmation 固定盘口，不订阅行情。
const alerts = {
  价格提醒: [
    ...BOOK_ASKS.slice(0, 3).map(({ price }) => ({ field: '最新价上穿', threshold: price.toFixed(1) })),
    ...BOOK_BIDS.slice(0, 3).map(({ price }) => ({ field: '最新价下穿', threshold: price.toFixed(1) })),
  ],
  成交提醒: [
    ...BOOK_ASKS.slice(0, 3).map(({ size }) => ({ field: '主动买入量 ≥', threshold: `${size} 张` })),
    ...BOOK_BIDS.slice(0, 3).map(({ size }) => ({ field: '主动卖出量 ≥', threshold: `${size} 张` })),
  ],
}
type AlertRow = { field: string; threshold: string }
const alertId = (row: AlertRow) => `${row.field} ${row.threshold}`
const layout = [
  { id: 'symbol', label: '品种', width: 190, visible: true },
  { id: 'field', label: '条件', width: 180, visible: true },
  { id: 'threshold', label: '阈值', width: 140, visible: true },
  { id: 'enabled', label: '启用', width: 80, visible: true },
]

function Alerts() {
  const [enabled, setEnabled] = useState<Record<string, boolean>>({})
  const columns: GridColumn<AlertRow>[] = [
    { id: 'symbol', text: () => 'BTC-USDT-SWAP' },
    { id: 'field', text: (row) => row.field },
    { id: 'threshold', text: (row) => row.threshold },
    {
      id: 'enabled',
      type: 'custom',
      text: (row) => (enabled[alertId(row)] === false ? '已停用' : '已启用'),
      cell: (row) => (
        <Switch
          aria-label={alertId(row)}
          checked={enabled[alertId(row)] ?? true}
          onCheckedChange={(checked) => setEnabled((prev) => ({ ...prev, [alertId(row)]: checked }))}
        />
      ),
    },
  ]
  return (
    <Tabs defaultValue="价格提醒">
      <TabsList aria-label="提醒类型">
        {Object.keys(alerts).map((label) => (
          <TabsTrigger key={label} value={label}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {Object.entries(alerts).map(([label, rows]) => (
        <TabsContent key={label} value={label}>
          <DataGrid
            label={label}
            columns={columns}
            layout={layout}
            rows={rows}
            rowId={alertId}
            density="comfortable"
            stretch
            fit
          />
        </TabsContent>
      ))}
    </Tabs>
  )
}

export function WaveMonitor({ id }: { id: string }) {
  if (id === 'wave-alerts') return <Alerts />
  if (id === 'wave-monitor') return <Monitor />
  return null
}
