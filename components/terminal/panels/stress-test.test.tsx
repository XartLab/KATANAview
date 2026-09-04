// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StressTestPanel } from './stress-test'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('risk stress test surface', () => {
  it('switches scenarios and keeps source provenance visible', async () => {
    for (const width of [1440, 390]) {
      window.innerWidth = width
      await act(async () => root.render(<StressTestPanel />))
      expect(host.textContent).toContain('压力测试')
      expect(host.textContent).toContain('SYNTHETIC FIXTURE')
      expect(host.textContent).toContain('组合总冲击')
      expect(host.querySelector('.stress-test-body') ?? host.querySelector('.panel-body')).toBeTruthy()
    }
    const scenarios = host.querySelectorAll<HTMLButtonElement>('.chip-btn')
    expect(scenarios.length).toBeGreaterThan(1)
    const initialImpact = host.querySelector('.quote-stats dd')?.textContent
    await act(async () => scenarios[1]!.click())
    expect(host.querySelector('.quote-stats dd')?.textContent).not.toBe(initialImpact)
  })
})
