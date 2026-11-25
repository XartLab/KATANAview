// SPDX-License-Identifier: AGPL-3.0-only
// datasets：数据集登记与源映射配置（决策记录 0030）。
// - `{ spec }`：直接登记一个数据集的能力声明（DatasetSpec，市场包 wire 的 schema，不另写一份）；
// - `{ source }`：指向一份按配置接数据源的 YAML（#450，服务的 exchanges/custom/config.ts 校验），它里面每个上游地址的域名都要在 permissions.network 里声明。
// 这里只登记声明；真把配置建成连接（带 token）是连接管理的事，不在装载层。
import { datasetSpecSchema, type DatasetSpec } from '@katanaview/market/wire/dataset'
import { z } from 'zod'
import { LIMITS } from '../limits.ts'
import { parseConfig, type CustomSourceConfig } from '../../exchanges/custom/config.ts'
import { PackError, type PackCategory, type PackFiles } from '../types.ts'
import { packPath } from './shared.ts'

const entry = z.union([z.object({ spec: datasetSpecSchema }).strict(), z.object({ source: packPath }).strict()])
const schema = z.array(entry).min(1).max(LIMITS.datasetEntries)
type Value = z.infer<typeof schema>

export type DatasetItemData =
  | { kind: 'spec'; spec: DatasetSpec }
  | { kind: 'source'; config: CustomSourceConfig; text: string; datasets: string[] }

async function readSource(files: PackFiles, path: string): Promise<{ config: CustomSourceConfig; text: string }> {
  const text = await files.readText(path)
  const parsed = parseConfig(text)
  if (!parsed.ok)
    throw new PackError(
      `${path} 的数据源配置不合格`,
      parsed.problems.map((p) => `${p.path.join('.') || '(根)'}：${p.code}${p.detail ? ` ${p.detail}` : ''}`),
    )
  return { config: parsed.config, text }
}

export const datasetsCategory: PackCategory<Value> = {
  name: 'datasets',
  schema,
  async needs(value, files) {
    const network = new Set<string>()
    for (const item of value) {
      if (!('source' in item)) continue
      const { config } = await readSource(files, item.source)
      for (const dataset of Object.values(config.datasets)) network.add(new URL(dataset.url).hostname.toLowerCase())
    }
    return { network: [...network] }
  },
  async load(value, { files }) {
    const items = []
    for (const item of value) {
      if ('spec' in item)
        items.push({ id: item.spec.id, data: { kind: 'spec', spec: item.spec } satisfies DatasetItemData })
      else {
        const { config, text } = await readSource(files, item.source)
        items.push({
          id: config.id,
          data: { kind: 'source', config, text, datasets: Object.keys(config.datasets) } satisfies DatasetItemData,
        })
      }
    }
    return { items }
  },
}
