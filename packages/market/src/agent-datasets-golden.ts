// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 测试夹具的合成表，不是界面文案 */
import golden from './agent-datasets.golden.json'
import type { DatasetRow, DatasetTable } from './wire/dataset'
import type { SourceInfo } from './wire/protocol'

// 四个只读数据集工具的金样例（决策记录 0064）：同一组数据源、表与选择，页面版（应用 src/agent/datasets-golden.test.ts，经工具表与 guard 执行）
// 与本机服务版（packages/service/src/tasks/service-tools.test.ts，服务直接执行）交给模型的字逐字相同。
// agent-datasets.golden.json 的 expected 是重构前（2026-12-23，main 66d5c89）的页面版跑出来的，所以它同时钉住「抽成共用纯函数前后页面版一字不变」。
// 只给测试用：读 JSON、展开合成的大表、按（数据源，数据集）给 query。

export type GoldenCall = { tool: string; args: unknown[] }

/** 一次调用的期望：短的存成解析后的值（看得懂），长的（截断的那张大表）存长度与 sha256。 */
export type GoldenExpected = { value: unknown } | { length: number; sha256: string }

export type AgentDatasetsGolden = {
  /** 「现在」（health 按它算落后几个交易日）与给 Agent 读回的时区名。 */
  now: number
  zone: string
  /** 外部内容分隔里的随机编号：两边都把 crypto.randomUUID 换成它。 */
  uuid: string
  infos: SourceInfo[]
  /** 连接窗里开着的连接（有行情的数据源要开着才能取）与「数据集来源」里的选择。 */
  open: string[]
  choices: Record<string, string>
  /** 页面那边的数据集可信度与形状能画的组件（应用测试核对它们跟应用的表一致；服务从页面同步拿到同样的两张表）。 */
  trust: Record<string, 'platform' | 'external'>
  views: Record<string, string[]>
  /** 连接的显示名：数据源 id（service:<id>）→ 名字。 */
  names: Record<string, string>
  calls: GoldenCall[]
  expected: GoldenExpected[]
}

type TableSpec =
  | { asOf: number; availableAt: number; source: DatasetTable['source']; rows: DatasetRow[] }
  | { asOf: number; availableAt: number; source: DatasetTable['source']; synthetic: { count: number } }
  | { error: string }

/** 合成的大表（读表的截断要它）：第 i 行代码 600000+i、简称补到 150 字。 */
const syntheticRows = (count: number): DatasetRow[] =>
  Array.from({ length: count }, (_, index) => ({
    symbol: `${600000 + index}.XSHG`,
    name: `合成股${index}`.padEnd(150, '·'),
    streak: (index % 5) + 1,
  }))

export function loadAgentDatasetsGolden(): AgentDatasetsGolden & {
  /** 数据源 id（service:<id>）→ 按数据集取表；表里没写的数据集取数出错。 */
  query(source: string): ((dataset: string, params: Record<string, unknown>) => Promise<DatasetTable>) | null
} {
  const data = golden as unknown as AgentDatasetsGolden & { tables: Record<string, TableSpec> }
  return {
    ...data,
    query(source) {
      const id = source.replace(/^service:/, '')
      if (!data.infos.some((info) => info.id === id && info.capabilities.query?.ok)) return null
      return (dataset) => {
        const spec = data.tables[`${id}|${dataset}`]
        if (!spec) return Promise.reject(new Error(`no table ${id}|${dataset}`))
        if ('error' in spec) return Promise.reject(new Error(spec.error))
        const rows = 'synthetic' in spec ? syntheticRows(spec.synthetic.count) : spec.rows
        return Promise.resolve({ dataset, asOf: spec.asOf, availableAt: spec.availableAt, source: spec.source, rows })
      }
    },
  }
}
