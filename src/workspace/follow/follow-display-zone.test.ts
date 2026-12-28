// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { displayZone, setDisplayZone } from '../../time/current'
import type { DisplayZone } from '../../time/zone'
import { followDisplayZone } from './follow-display-zone'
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

afterEach(() => setDisplayZone('local'))

describe('显示时区跟着个人偏好走', () => {
  it('先套一次；自己改的、别的标签页改的都跟上；别的偏好变了不重复套；停了就不再跟', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    const applied: DisplayZone[] = []
    const stop = followDisplayZone(controller, (zone) => applied.push(zone))
    controller.setDisplayZone('Asia/Shanghai')
    controller.setConnection('service:sim', true)
    createConsoleController(storage).setDisplayZone('utc')
    controller.receivePrefs()
    expect(applied).toEqual(['local', 'Asia/Shanghai', 'utc'])
    stop()
    controller.setDisplayZone('local')
    expect(applied).toHaveLength(3)
  })

  it('默认接到全局镜像上：time 层读到的就是偏好', () => {
    const controller = createConsoleController(memory())
    const stop = followDisplayZone(controller)
    controller.setDisplayZone('America/New_York')
    expect(displayZone()).toBe('America/New_York')
    stop()
  })
})
