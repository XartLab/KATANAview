// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { watchedPerps } from './derivatives-watch'

const state = (lists: string[][], panels: (string | null)[][]) =>
  ({
    prefs: {
      watchlists: lists.map((refs, index) => ({
        id: `l${index}`,
        name: 'x',
        items: refs.map((ref) => ({ type: 'symbol', ref })),
      })),
    },
    workspace: {
      workspaces: panels.map((symbols) => ({
        layout: { panes: [{ widgets: symbols.map((symbol) => ({ symbol })) }] },
      })),
    },
  }) as unknown as Parameters<typeof watchedPerps>[0]

describe('常驻订阅的品种', () => {
  it('取自选与所有工作区面板里的永续，去重、自选在前，现货、没选品种和不认识的场所不要', () => {
    expect(
      watchedPerps(
        state(
          [['BTCUSDT-PERP.OKX', 'ETHUSDT.OKX'], ['BTCUSDT-PERP.OKX']],
          [
            ['SOLUSDT-PERP.BINANCE', null, 'BTCUSDT.BINANCE'],
            ['ETHUSDT-PERP.OKX', 'X-PERP.NOWHERE'],
          ],
        ),
      ),
    ).toEqual(['BTCUSDT-PERP.OKX', 'SOLUSDT-PERP.BINANCE', 'ETHUSDT-PERP.OKX'])
  })
  it('什么都没有是空列表（界面要把这个也发过去，服务才会取消订阅）', () => {
    expect(watchedPerps(state([[]], [[]]))).toEqual([])
  })
})
