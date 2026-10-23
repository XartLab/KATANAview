// SPDX-License-Identifier: AGPL-3.0-only
// 数据集选定的来源存在个人偏好里（#450）：选了、改回自动、重开读回来；认不得的值不存。
import { describe, expect, it } from 'vite-plus/test'
import type { StoragePort } from './model'
import { createConsoleController } from './store'

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

describe('数据集来源的偏好', () => {
  it('选了就存、重开读回来；改回自动就删掉那一项；认不得的不存', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    controller.setDatasetSource('cn.indices', 'service:my-indices')
    controller.setDatasetSource('cn.snapshot', 'not-a-source')
    expect(controller.store.state.prefs.datasetSources).toEqual({ 'cn.indices': 'service:my-indices' })
    expect(createConsoleController(storage).store.state.prefs.datasetSources).toEqual({
      'cn.indices': 'service:my-indices',
    })
    controller.setDatasetSource('cn.indices', null)
    expect(controller.store.state.prefs.datasetSources).toEqual({})
  })
})
