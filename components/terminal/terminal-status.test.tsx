// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TerminalStatus, type TerminalStatusValue } from './terminal-status'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('TerminalStatus', () => {
  it.each([
    ['LIVE', 'live'],
    ['FIXTURE', 'fixture'],
    ['STALE', 'stale'],
    ['ERROR', 'error'],
    ['LOCKED', 'locked'],
  ] as const)('keeps %s as a visible semantic state', (status: TerminalStatusValue, tone) => {
    act(() => root.render(<TerminalStatus status={status} detail="SINA" />))

    const badge = container.querySelector('.terminal-status')
    expect(badge?.className).toContain(`terminal-status--${tone}`)
    expect(badge?.getAttribute('data-status')).toBe(status)
    expect(badge?.textContent).toContain(status)
    expect(badge?.textContent).toContain('SINA')
    expect(badge?.getAttribute('aria-label')).toBe(`${status} · SINA`)
    expect(badge?.querySelector('.terminal-status-marker')).not.toBeNull()
  })

  it('preserves an explicit product label without changing the canonical state', () => {
    act(() => root.render(<TerminalStatus status="FIXTURE" label="FIXTURE PLAYBACK" />))

    const badge = container.querySelector('.terminal-status')
    expect(badge?.textContent).toContain('FIXTURE PLAYBACK')
    expect(badge?.getAttribute('data-status')).toBe('FIXTURE')
  })
})
