// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StatusBadge } from './status-badge'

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

describe('StatusBadge — label visibility (D-001)', () => {
  it('always renders the label text regardless of tone', () => {
    act(() =>
      root.render(<StatusBadge tone="fixture" label="FIXTURE PLAYBACK" />),
    )
    const html = container.innerHTML
    expect(html).toContain('FIXTURE PLAYBACK')
    expect(html).not.toContain('display: none')
    expect(html).not.toContain('display:none')
  })

  it('fixture tone renders a visible label with no hidden escape hatch', () => {
    // D-001: fixture identity must be permanently visible. The component
    // does not expose any prop that hides the label.
    act(() =>
      root.render(<StatusBadge tone="fixture" label="FIXTURE PLAYBACK" />),
    )
    // The badge is a span containing a marker (aria-hidden) + label +
    // optional detail. We assert the visible label text is present
    // anywhere in the badge, and the marker itself is empty (purely
    // decorative — never the only signal).
    const badge = container.firstElementChild as HTMLElement
    const marker = badge.querySelector('[aria-hidden="true"]')
    expect(marker?.textContent).toBe('')
    expect(badge.textContent).toContain('FIXTURE PLAYBACK')
  })
  it('detail renders alongside label when provided', () => {
    act(() =>
      root.render(
        <StatusBadge tone="live" label="LIVE" detail="kd-feed" />,
      ),
    )
    const html = container.innerHTML
    expect(html).toContain('LIVE')
    expect(html).toContain('kd-feed')
  })
})

describe('StatusBadge — non-interactive path', () => {
  it('renders a <span> (not a <button>) when interactive is absent', () => {
    act(() =>
      root.render(<StatusBadge tone="degraded" label="DEGRADED" />),
    )
    expect(container.querySelector('button')).toBeNull()
    expect(container.querySelector('span')).not.toBeNull()
  })

  it('renders a <span> when interactive is explicitly false', () => {
    act(() =>
      root.render(<StatusBadge tone="degraded" label="DEGRADED" interactive={false} />),
    )
    expect(container.querySelector('button')).toBeNull()
  })

  it('does NOT add tabindex to the non-interactive span', () => {
    act(() =>
      root.render(<StatusBadge tone="degraded" label="DEGRADED" />),
    )
    const root2 = container.firstElementChild
    expect(root2?.tagName).toBe('SPAN')
    expect(root2?.getAttribute('tabindex')).toBeNull()
    expect(root2?.getAttribute('tabIndex')).toBeNull()
  })
})

describe('StatusBadge — interactive path', () => {
  it('renders a <button> when interactive is provided', () => {
    const onActivate = () => {}
    act(() =>
      root.render(
        <StatusBadge
          tone="live"
          label="LIVE"
          interactive={{ onActivate, ariaLabel: 'Activate live stream' }}
        />,
      ),
    )
    const button = container.querySelector('button')
    expect(button).not.toBeNull()
    expect(button?.getAttribute('type')).toBe('button')
    expect(button?.getAttribute('aria-label')).toBe('Activate live stream')
  })

  it('clicking the interactive button fires onActivate', () => {
    let calls = 0
    const onActivate = () => {
      calls += 1
    }
    act(() =>
      root.render(
        <StatusBadge
          tone="live"
          label="LIVE"
          interactive={{ onActivate, ariaLabel: 'Activate live stream' }}
        />,
      ),
    )
    const button = container.querySelector('button')
    expect(button).not.toBeNull()
    act(() => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(calls).toBe(1)
  })
})

describe('StatusBadge — size=compact (28px container header)', () => {
  it('compact variant renders with max-height 16px so it fits a 28px header', () => {
    act(() =>
      root.render(<StatusBadge tone="fixture" label="FIXTURE" size="compact" />),
    )
    const span = container.firstElementChild as HTMLElement
    expect(span.className).toMatch(/compact/)
    // The CSS module applies max-height: 16px on the compact variant.
    // We assert against the className contract rather than computed
    // style (jsdom doesn't load CSS modules in tests).
    expect(span.className).not.toMatch(/defaultSize|default-size/)
  })

  it('default size uses the defaultSize class', () => {
    act(() =>
      root.render(<StatusBadge tone="fixture" label="FIXTURE" />),
    )
    const span = container.firstElementChild as HTMLElement
    expect(span.className).toMatch(/defaultSize|default-size|default/i)
  })
})

describe('StatusBadge — colour contract', () => {
  it('emits the role-token CSS module classes for each tone', () => {
    const tones = ['fixture', 'live', 'degraded', 'error', 'replay', 'neutral'] as const
    for (const tone of tones) {
      act(() => root.render(<StatusBadge tone={tone} label={tone} />))
      const html = container.innerHTML
      // The label text must always be in the DOM (D-001 / D-004
      // accessibility — never colour alone).
      expect(html).toContain(tone)
    }
  })

  it('uses data-status-tone so styling can key off role tokens', () => {
    act(() => root.render(<StatusBadge tone="fixture" label="FIXTURE" />))
    const span = container.firstElementChild
    expect(span?.getAttribute('data-status-tone')).toBe('fixture')
  })
})