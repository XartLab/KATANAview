// SPDX-License-Identifier: AGPL-3.0-only
import { MessageProcessor } from '@a2ui/web_core/processing'
import { katanaCatalog } from '@katana-ui/react/a2ui'
import { expect, it, vi } from 'vite-plus/test'
import { checkDefinition, COMPONENT_NAMES, boundKeys } from './definition'
import { KIT_NAMES, KIT_VIEWS, LOCAL_LAYOUT } from './kit-views'
import { bindKitData, kitValue } from './kit-data'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { env } from './ashare-test-env'
import { BUILT_IN_TOOLS } from './tools'
import { kitRequest } from './agent-guide'

const query = { '@call': 'query', args: { dataset: 'cn.snapshot' } }
const definition = (item: Record<string, unknown>) => ({ title: 'test', components: [{ id: 'root', ...item }] })
const peers = BUILT_IN_TOOLS.find((tool) => tool.id === 'cn-snapshot-peers')!.definition

it('自动覆盖完整的 KatanaUI 目录，重名布局只保留工作台实现', () => {
  const local = COMPONENT_NAMES.filter((n) => !KIT_NAMES.includes(n))
  const kit = [...katanaCatalog.components.keys()]
  expect(kit.filter((n) => local.includes(n)).sort()).toEqual([...LOCAL_LAYOUT].sort())
  expect(kit.filter((n) => !local.includes(n)).sort()).toEqual([...KIT_NAMES].sort())
  const catalog = createKatanaCatalog(env).catalogSchema as {
    components: Record<string, { properties: Record<string, unknown> }>
  }
  for (const [name, policy] of Object.entries(KIT_VIEWS)) {
    const props = catalog.components[name].properties
    const sample = { component: name, ...Object.fromEntries(policy.data.map((key) => [key, query])) }
    if (name === 'KatanaPasswordInput') {
      expect(checkDefinition(definition(sample)).ok).toBe(false)
      continue
    }
    expect(checkDefinition(definition(sample)).ok, name).toBe(true)
    for (const key of [...policy.data, ...policy.optional]) {
      expect(props, name).toHaveProperty(key)
      for (const invalid of [
        [{ value: 1 }],
        { '@path': '/params/fake' },
        { '@call': 'field', args: { table: [{ value: 7 }], column: 'value' } },
        { '@call': 'madeUp' },
      ]) {
        expect(checkDefinition(definition({ ...sample, [key]: invalid })).ok, name + '.' + key).toBe(false)
      }
    }
  }
})

it('报表、同业和公告共用一次查询；投影成不同字段，引用、密码与外链不能绕过校验', () => {
  const components = [
    { id: 'root', component: 'Column', children: ['s', 'p', 'n'] },
    { id: 's', component: 'KatanaStatementTable', items: query, periods: query, values: query },
    { id: 'p', component: 'KatanaCompsTable', rows: query },
    { id: 'n', component: 'KatanaNewsReader', body: query },
  ]
  const tool = { title: 'linked', components }
  expect(checkDefinition(tool).ok).toBe(true)
  expect(boundKeys(tool).has('symbol')).toBe(true)
  expect(kitRequest('KatanaStatementTable')).toContain('items、periods、values')
  expect(bindKitData(components).slots).toEqual({ v0: null, v1: null, v2: null, v3: null, v4: null })
  expect(checkDefinition(definition({ component: 'Card', child: 'gone' })).ok).toBe(false)
  expect(checkDefinition(definition({ component: 'Tabs', tabs: [{ child: 'root' }] })).ok).toBe(false)
  expect(checkDefinition(definition({ component: 'KatanaTextField', inputType: 'password' })).ok).toBe(false)
  expect(
    checkDefinition(definition({ component: 'KatanaNewsReader', body: query, source: 'https://example.org' })).ok,
  ).toBe(false)
  const rows = [{ itemId: 'profit', itemLabel: '利润', periodId: '2026', value: 0, text: 'a\nb' }]
  expect(kitValue(components[1], 'values', { rows }, null)).toEqual({ profit: { '2026': 0 } })
  expect(kitValue(components[1], 'values', { rows: [...rows, ...rows] }, null)).toBeNull()
  expect(kitValue(components[3], 'body', { rows }, null)).toEqual(['a', 'b'])
})

it('按成交额选择同一批样本，当前标的在样本外时换掉末位，百分数只换算一次', () => {
  const rows = Array.from({ length: 205 }, (_, i) => ({
    symbol: String(i),
    amount: i,
    changePercent: i === 0 ? 0.5 : null,
  }))
  const data = kitValue(peers.components[0], 'rows', { rows }, '0')
  expect(data).toHaveLength(200)
  expect(data).toContainEqual(
    expect.objectContaining({ subject: true, symbol: '0', values: expect.objectContaining({ changePercent: 50 }) }),
  )
  expect(data).not.toContainEqual(expect.objectContaining({ symbol: '5' }))
  expect(rows[0].symbol).toBe('0')
})

it('用真实的 A 股查询更新两个组件，换联动品种不重复取数，卸载后不再写入', async () => {
  const provider = env.dataset('cn.snapshot')!
  const ask = vi.fn(provider.query)
  const catalog = createKatanaCatalog({ ...env, dataset: () => ({ ...provider, query: ask }) })
  const processor = new MessageProcessor([catalog], undefined, { version: '1.0' })
  const surfaceId = 'peers'
  const item = { ...peers.components[0], rows: query }
  const wired = bindKitData([
    { id: 'root', component: 'Column', children: ['a', 'b'] },
    { ...item, id: 'a' },
    { ...item, id: 'b' },
  ])
  processor.processMessages([
    {
      version: '1.0',
      createSurface: {
        surfaceId,
        catalogId: CATALOG_ID,
        components: wired.components,
        dataModel: { symbol: '605990.XSHG', _kit: wired.slots },
      },
    },
  ])
  const surface = processor.model.surfacesMap.get(surfaceId)!
  const stop = wired.connect(surface)
  const active = (id: string) =>
    surface.dataModel.get<{ subject: boolean; symbol: string }[]>('/_kit/' + id)?.find((row) => row.subject)?.symbol
  try {
    await vi.waitFor(() => expect(active('v0')).toBe('605990.XSHG'))
    surface.dataModel.set('/symbol', '920999.BJSE', true)
    await vi.waitFor(() => expect(active('v1')).toBe('920999.BJSE'))
    expect(ask).toHaveBeenCalledTimes(1)
    stop()
    surface.dataModel.set('/symbol', '605990.XSHG', true)
    expect(active('v0')).toBe('920999.BJSE')
  } finally {
    processor.processMessages([{ version: '1.0', deleteSurface: { surfaceId } }])
  }
})
