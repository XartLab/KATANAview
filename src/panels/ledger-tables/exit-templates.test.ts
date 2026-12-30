// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  DEFAULT_EXIT_TEMPLATES,
  deleteExitTemplate,
  loadExitTemplates,
  saveExitTemplate,
  type TemplateStorage,
} from './exit-templates'

function memoryStorage(): TemplateStorage {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
  }
}

describe('exit-templates', () => {
  it('returns built-in defaults when storage is empty or corrupted', () => {
    const store = memoryStorage()
    expect(loadExitTemplates(store)).toHaveLength(DEFAULT_EXIT_TEMPLATES.length)
    store.setItem('katanaview.order-ticket.exit-templates.v1', '{not-json')
    expect(loadExitTemplates(store)).toHaveLength(DEFAULT_EXIT_TEMPLATES.length)
  })

  it('saves, updates, and deletes custom templates while protecting built-ins', () => {
    const store = memoryStorage()
    const afterSave = saveExitTemplate(
      {
        id: 'custom-1',
        name: 'Breakout 3%/1.5%',
        mode: 'percent',
        takeProfit: '3',
        stopLoss: '1.5',
        watchMode: 'bid_ask',
        autoCancel: true,
      },
      store,
    )
    expect(afterSave.some((item) => item.id === 'custom-1' && item.watchMode === 'bid_ask')).toBe(true)

    const afterDeleteBuiltin = deleteExitTemplate(DEFAULT_EXIT_TEMPLATES[0]!.id, store)
    expect(afterDeleteBuiltin.some((item) => item.id === DEFAULT_EXIT_TEMPLATES[0]!.id)).toBe(true)

    const afterDeleteCustom = deleteExitTemplate('custom-1', store)
    expect(afterDeleteCustom.some((item) => item.id === 'custom-1')).toBe(false)
  })

  it('多级和自动规则存了能原样读回；缺字段的档位整条丢掉', () => {
    const store = memoryStorage()
    const base = { mode: 'ticks', takeProfit: '', stopLoss: '', watchMode: 'last', autoCancel: true } as const
    const levels = [
      { percent: '50', takeProfit: '10', stopLoss: '5' },
      { percent: '50', takeProfit: '', stopLoss: '8' },
    ]
    const autoStop = { trailing: { unit: 'money', distance: '20', step: '10' } } as const
    saveExitTemplate({ ...base, id: 'multi', name: '两档', levels }, store)
    saveExitTemplate({ ...base, id: 'auto', name: '移动', stopLoss: '5', autoStop }, store)
    const read = loadExitTemplates(store)
    expect(read.find((x) => x.id === 'multi')?.levels).toEqual(levels)
    expect(read.find((x) => x.id === 'auto')?.autoStop).toEqual(autoStop)
    store.setItem(
      'katanaview.order-ticket.exit-templates.v1',
      JSON.stringify([{ ...base, id: 'bad', name: '坏', levels: [{ percent: '50' }] }]),
    )
    expect(loadExitTemplates(store).some((x) => x.id === 'bad')).toBe(false)
  })
})
