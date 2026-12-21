// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { hotkeyBindings, setHotkeyBindings, type HotkeyBindings } from '../../hotkeys/bindings'
import { followHotkeys } from './follow-hotkeys'
import type { StoragePort } from '../model'
import { createConsoleController } from '../store'

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

afterEach(() => setHotkeyBindings({}))

describe('改过的快捷键跟着个人偏好走', () => {
  it('先套一次；自己改的、别的标签页改的都跟上；别的偏好变了不重复套；停了就不再跟', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    const applied: HotkeyBindings[] = []
    const stop = followHotkeys(controller, (bindings) => applied.push(bindings))
    controller.setHotkey('chart.resetView', ['Alt+Y'])
    controller.setDisplayZone('utc')
    createConsoleController(storage).setHotkey('chart.resetView', null)
    controller.receivePrefs()
    expect(applied).toEqual([{}, { 'chart.resetView': ['Alt+Y'] }, {}])
    stop()
    controller.setHotkey('tape.clear', [])
    expect(applied).toHaveLength(3)
  })

  it('默认接到全局镜像上：hotkeys 层读到的就是偏好', () => {
    const controller = createConsoleController(memory())
    const stop = followHotkeys(controller)
    controller.setHotkey('chart.goToDate', ['Alt+Y'])
    expect(hotkeyBindings()).toEqual({ 'chart.goToDate': ['Alt+Y'] })
    stop()
  })
})
