// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { dragSnapshot, registerDragSource } from './agent-drag-source'

it('拖动时只取起点的快照；行情变了不改已取的值，卸载后不再带出旧数据', () => {
  const plot = new EventTarget()
  let close = '92.25'
  let picked: string | null = null
  plot.addEventListener('pointerdown', (event) => {
    picked = dragSnapshot(event)
  })
  const remove = registerDragSource(plot, () => '收 ' + close)
  plot.dispatchEvent(new Event('pointerdown'))
  close = '93.75'
  expect(picked).toBe('收 92.25')
  plot.dispatchEvent(new Event('pointerdown'))
  expect(picked).toBe('收 93.75')
  remove()
  plot.dispatchEvent(new Event('pointerdown'))
  expect(picked).toBeNull()
})
