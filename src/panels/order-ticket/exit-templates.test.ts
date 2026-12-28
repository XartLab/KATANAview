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
})
