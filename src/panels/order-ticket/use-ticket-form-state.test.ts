// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createInitialTicketFormState, ticketFormReducer } from './use-ticket-form-state'

describe('ticketFormReducer', () => {
  it('seeds price on first quote and clears/restores auto-seeded price across feed disconnect', () => {
    let state = createInitialTicketFormState()
    state = ticketFormReducer(state, { type: 'syncSeed', instrument: 'BTC-USDT', last: '65000' })
    expect(state.prices.price).toBe('65000')
    expect(state.seeded).toEqual({ instrument: 'BTC-USDT', price: '65000' })

    // Disconnect clears the auto-seeded price
    state = ticketFormReducer(state, { type: 'syncSeed', instrument: 'BTC-USDT', last: null })
    expect(state.prices.price).toBe('')
    expect(state.seeded).toEqual({ instrument: 'BTC-USDT', price: null })

    // Reconnect fills new quote when input is still empty
    state = ticketFormReducer(state, { type: 'syncSeed', instrument: 'BTC-USDT', last: '65100' })
    expect(state.prices.price).toBe('65100')
  })

  it('preserves user-edited price across feed disconnect', () => {
    let state = createInitialTicketFormState()
    state = ticketFormReducer(state, { type: 'syncSeed', instrument: 'BTC-USDT', last: '65000' })
    state = ticketFormReducer(state, { type: 'setPrice', key: 'price', value: '64200' })
    state = ticketFormReducer(state, { type: 'syncSeed', instrument: 'BTC-USDT', last: null })
    expect(state.prices.price).toBe('64200')
  })

  it('exits BBO mode and clears message on manual price input', () => {
    let state = createInitialTicketFormState()
    state = ticketFormReducer(state, { type: 'toggleBbo', mode: 'counter' })
    state = ticketFormReducer(state, { type: 'setMessage', message: { text: 'err', bad: true } })
    expect(state.bbo).toBe('counter')

    state = ticketFormReducer(state, { type: 'setPrice', key: 'price', value: '100' })
    expect(state.bbo).toBeNull()
    expect(state.message).toBeNull()
    expect(state.prices.price).toBe('100')
  })

  it('enables exits and clears ticks mode when chart drag sets takeProfit', () => {
    let state = createInitialTicketFormState()
    state = ticketFormReducer(state, { type: 'flipTicks', key: 'takeProfit', nextValue: '10' })
    expect(state.byTicks.takeProfit).toBe(true)

    state = ticketFormReducer(state, { type: 'applyChartPrice', field: 'takeProfit', price: '70000' })
    expect(state.exitsOn).toBe(true)
    expect(state.byTicks.takeProfit).toBe(false)
    expect(state.prices.takeProfit).toBe('70000')
  })
})

  it('applies exit templates and toggles percent/OCO/closeOnTrigger state deterministically', () => {
    let state = createInitialTicketFormState()
    state = ticketFormReducer(state, {
      type: 'applyExitTemplate',
      template: {
        id: 't1',
        name: 'Swing +2%/-1%',
        mode: 'percent',
        takeProfit: '2',
        stopLoss: '1',
        watchMode: 'mark',
        autoCancel: true,
      },
    })
    expect(state.exitsOn).toBe(true)
    expect(state.byPercent).toBe(true)
    expect(state.prices.takeProfit).toBe('2')
    expect(state.prices.stopLoss).toBe('1')
    expect(state.watchMode).toBe('mark')

    state = ticketFormReducer(state, { type: 'setOcoEnabled', enabled: true })
    state = ticketFormReducer(state, { type: 'setOcoGroupId', groupId: 'oco-a' })
    state = ticketFormReducer(state, { type: 'setCloseOnTrigger', enabled: true })
    expect(state.ocoEnabled).toBe(true)
    expect(state.ocoGroupId).toBe('oco-a')
    expect(state.closeOnTrigger).toBe(true)
  })
