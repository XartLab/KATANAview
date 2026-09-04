// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DataCapabilityMatrix } from '@/lib/data-management'
import { CapabilityRouting } from './capability-routing'

let container: HTMLDivElement
let root: Root

const matrix: DataCapabilityMatrix = {
  tickflow_tier: 'plugin',
  capabilities: [
    {
      id: 'daily',
      label: '日线',
      desc: '日线行情',
      field: 'daily_data_provider',
      default: 'tushare',
      tf_tier: 'full',
      tf_available: true,
      usable: true,
      current: 'tushare',
      current_display: 'Tushare',
      effective: 'tickflow',
      effective_display: 'TickFlow',
      candidates: [
        { name: 'tickflow', display: 'TickFlow', kind: 'builtin', available: true, status: 'ready', note: null },
        { name: 'custom_source', display: 'Custom Source', kind: 'custom', available: true, status: 'ready', note: null },
      ],
      pending: [
        { name: 'akshare', display: 'AkShare', kind: 'plugin', available: false, status: 'pending', note: '插件未安装' },
      ],
    },
    {
      id: 'full_minute',
      label: '全量分钟线',
      desc: '分钟线全量数据',
      field: null,
      default: 'tickflow',
      tf_tier: 'full',
      tf_available: true,
      usable: true,
      current: 'tickflow',
      current_display: 'TickFlow',
      effective: 'tickflow',
      effective_display: 'TickFlow',
      candidates: [],
      pending: [],
    },
  ],
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('CapabilityRouting', () => {
  it('shows independent dataset routes, readiness, and fixed capabilities', async () => {
    const onRoute = vi.fn()
    await act(async () => {
      root.render(
        <CapabilityRouting
          matrix={matrix}
          loading={false}
          error=""
          pending={false}
          onRetry={vi.fn()}
          onRoute={onRoute}
        />,
      )
    })

    expect(container.textContent).toContain('每个数据集独立选择提供方')
    expect(container.textContent).toContain('TickFlow · tickflow')
    expect(container.textContent).toContain('插件未安装')
    expect(container.textContent).toContain('固定能力')
    expect(container.querySelector('select[aria-label="路由日线"]')).not.toBeNull()
    expect(container.querySelector('select[aria-label="路由全量分钟线"]')).toBeNull()

    const route = container.querySelector<HTMLSelectElement>('select[aria-label="路由日线"]')!
    await act(async () => {
      route.value = 'custom_source'
      route.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(onRoute).toHaveBeenCalledWith('daily_data_provider', 'custom_source')
  })

  it('disables route selection while an update is pending', async () => {
    await act(async () => {
      root.render(
        <CapabilityRouting
          matrix={matrix}
          loading={false}
          error=""
          pending={true}
          onRetry={vi.fn()}
          onRoute={vi.fn()}
        />,
      )
    })

    expect(container.querySelector<HTMLSelectElement>('select[aria-label="路由日线"]')?.disabled).toBe(true)
  })

  it('shows retry for an unavailable matrix and preserves the error contract', async () => {
    const onRetry = vi.fn()
    await act(async () => {
      root.render(
        <CapabilityRouting
          matrix={null}
          loading={false}
          error="数据服务请求失败"
          pending={false}
          onRetry={onRetry}
          onRoute={vi.fn()}
        />,
      )
    })

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('能力路由不可用')
    await act(async () => container.querySelector<HTMLButtonElement>('button')!.click())
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
