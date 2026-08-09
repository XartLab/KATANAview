import { describe, expect, it } from 'vitest'
import type { IBrokerConnectionAdapterHost, IBrokerTerminal } from './broker/types'
import {
  TRADING_TERMINAL_FEATURES,
  resolveTradingTerminalPolicy,
  type BrokerFactory,
} from './trading-terminal-policy'

describe('TradingTerminal policy', () => {
  it('is read-only by default and omits broker fields', () => {
    const resolved = resolveTradingTerminalPolicy({})

    expect(resolved.hasBroker).toBe(false)
    expect(resolved.brokerFactory).toBeUndefined()
    expect(resolved.brokerConfig).toBeUndefined()
    expect(resolved.enabledFeatures).toEqual([])
    expect(resolved.disabledFeatures).toEqual(expect.arrayContaining([...TRADING_TERMINAL_FEATURES]))
  })

  it('does not allow enabled features or generic options to reopen trading', () => {
    const injectedFactory = (() => ({} as IBrokerTerminal)) as BrokerFactory
    const resolved = resolveTradingTerminalPolicy({
      enabledFeatures: ['header_widget', 'dom_widget', 'order_panel'],
      options: {
        broker_factory: injectedFactory,
        broker_config: { unsafe: true },
        brokerConfig: { unsafe: true },
        enabled_features: ['buy_sell_buttons'],
        disabled_features: [],
        fullscreen: true,
      },
    })

    expect(resolved.enabledFeatures).toEqual(['header_widget'])
    expect(resolved.sanitizedOptions).toEqual({ fullscreen: true })
    expect(resolved.brokerFactory).toBeUndefined()
  })

  it('preserves an explicit broker factory and lets disabled features win conflicts', () => {
    const brokerFactory: BrokerFactory = (_host: IBrokerConnectionAdapterHost) => ({} as IBrokerTerminal)
    const resolved = resolveTradingTerminalPolicy({
      brokerFactory,
      enabledFeatures: ['dom_widget', 'header_widget'],
      disabledFeatures: ['dom_widget'],
    })

    expect(resolved.hasBroker).toBe(true)
    expect(resolved.brokerFactory).toBe(brokerFactory)
    expect(resolved.brokerConfig).toBeDefined()
    expect(resolved.enabledFeatures).toEqual(['header_widget'])
    expect(resolved.disabledFeatures).toContain('dom_widget')
  })

  it('creates the built-in mock only after explicit opt-in', () => {
    const resolved = resolveTradingTerminalPolicy({ brokerMode: 'mock' })

    expect(resolved.hasBroker).toBe(true)
    expect(resolved.brokerFactory).toBeTypeOf('function')
    expect(resolved.enabledFeatures).toEqual(expect.arrayContaining(['trading_account_manager', 'order_panel']))
  })

  it('preserves non-trading widget options', () => {
    const resolved = resolveTradingTerminalPolicy({
      options: { fullscreen: true, loading_screen: { backgroundColor: '#000' } },
    })

    expect(resolved.sanitizedOptions).toEqual({
      fullscreen: true,
      loading_screen: { backgroundColor: '#000' },
    })
  })
})
