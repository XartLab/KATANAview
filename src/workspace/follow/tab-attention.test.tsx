// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertTrigger } from '@katanaview/alerts'
import type { Trade } from '@katanaview/ledger'
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import type { AlertMirror } from '../../connections/service/alerts-mirror'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { markTone } from '../../panels/kit/attention'
import { followTabAttention } from './follow-tab-attention'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY, type StoragePort } from '../model'
import { PaneFrame, type PaneFrameActions } from '../pane/PaneFrame'
import { createConsoleController } from '../store'
import { markText } from './tab-attention'

// 看不见的页签有事时点灯（#2291）：只记没在前面的页签、成了当前页就清掉、Agent 发不了；三个事件源；页签上画灯、读屏名字带上原因。

beforeAll(() => activateLocale('zh-CN'))

const SYMBOL = 'SIM1USDT-PERP.SIM'

const memory = (): StoragePort => {
  const data = new Map<string, string>([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

/**
 * p1：图表（看 SIM1USDT）叠在成交表后面，成交表在前；p2：告警、订单叠在仓位后面，仓位在前。
 * 看不见的是图表、告警、订单。
 */
function setup() {
  const controller = createConsoleController(memory())
  const workspaceId = controller.store.state.workspace.activeWorkspaceId
  const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
  controller.panelAction(chart, { type: 'symbol', symbol: SYMBOL })
  const trades = controller.addWidget(workspaceId, 'p1', 'trades')!
  const alerts = controller.addWidget(workspaceId, 'p2', 'alerts')!
  const orders = controller.addWidget(workspaceId, 'p2', 'orders')!
  const positions = controller.addWidget(workspaceId, 'p2', 'positions')!
  const marks = () => controller.store.state.attention
  return { controller, workspaceId, chart, trades, alerts, orders, positions, marks }
}

describe('页签上的记号', () => {
  it('只记没在前面的页签；在前面的面板看得见，不记', () => {
    const { controller, chart, trades, marks } = setup()
    expect(controller.panelAction(chart, { type: 'attention', topic: 'alert', on: true }).ok).toBe(true)
    expect(controller.panelAction(chart, { type: 'attention', topic: 'alert', on: true }).ok).toBe(true)
    expect(controller.panelAction(trades, { type: 'attention', topic: 'fill', on: true }).ok).toBe(true)
    expect(marks()).toEqual({ [chart]: { alert: 2 } })
  })

  it('断线只记有没有；恢复了撤掉断线这一类，别的留着', () => {
    const { controller, chart, marks } = setup()
    controller.panelAction(chart, { type: 'attention', topic: 'feed', on: true })
    controller.panelAction(chart, { type: 'attention', topic: 'feed', on: true })
    controller.panelAction(chart, { type: 'attention', topic: 'alert', on: true })
    expect(marks()[chart]).toEqual({ feed: 1, alert: 1 })
    controller.panelAction(chart, { type: 'attention', topic: 'feed', on: false })
    expect(marks()[chart]).toEqual({ alert: 1 })
    controller.panelAction(chart, { type: 'attention', topic: 'alert', on: false })
    expect(marks()[chart]).toBeUndefined()
  })

  it('切到那一页就清掉，别的页签的照旧', () => {
    const { controller, workspaceId, chart, alerts, marks } = setup()
    controller.panelAction(chart, { type: 'attention', topic: 'alert', on: true })
    controller.panelAction(alerts, { type: 'attention', topic: 'alert', on: true })
    controller.selectWidgetTab(workspaceId, 'p1', 0)
    expect(marks()).toEqual({ [alerts]: { alert: 1 } })
  })

  it('换页的不管是哪条路（关掉前面那个）都清；面板关了记号跟着没', () => {
    const { controller, workspaceId, chart, alerts, orders, marks } = setup()
    controller.panelAction(chart, { type: 'attention', topic: 'alert', on: true })
    controller.panelAction(orders, { type: 'attention', topic: 'fill', on: true })
    controller.panelAction(alerts, { type: 'attention', topic: 'alert', on: true })
    // 关掉 p1 在前面的成交表：图表成了当前页。
    controller.closeWidgetTab(workspaceId, 'p1', 1)
    expect(marks()[chart]).toBeUndefined()
    // 关掉 p2 里看不见的订单：记号跟着没。
    controller.closeWidgetTab(workspaceId, 'p2', 1)
    expect(marks()).toEqual({ [alerts]: { alert: 1 } })
  })

  it('Agent 发不了：页签上的灯只认工作台自己的事件源', () => {
    const { controller, chart, marks } = setup()
    const result = controller.panelAction(chart, { type: 'attention', topic: 'alert', on: true }, { agent: 'claude' })
    expect(result.ok).toBe(false)
    expect(marks()).toEqual({})
  })

  it('灯取最重的一类，一句话由重到轻', () => {
    expect(markTone({ fill: 3 })).toBe('on')
    expect(markTone({ fill: 3, alert: 1 })).toBe('warn')
    expect(markTone({ fill: 3, alert: 1, feed: 1 })).toBe('danger')
    expect(markTone(undefined)).toBeNull()
    expect(markText({ fill: 3, alert: 2, feed: 1 })).toBe('数据源断开、2 次告警、3 笔成交')
  })
})

const trigger = (id: string, symbol: string) => ({ id, alert: 'a1', symbol, at: 1, last: 1 }) as AlertTrigger
/** 假的告警镜像：fire 把一批新触发报给订阅的人（真镜像第一次读到的旧记录不报，这里也就不报）。 */
const alertFeed = () => {
  const listeners = new Set<(fired: readonly AlertTrigger[]) => void>()
  return {
    onFired: (listener: (fired: readonly AlertTrigger[]) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    fire: (entries: AlertTrigger[]) => {
      for (const listener of listeners) listener(entries)
    },
  }
}

/** 假的台账与执行客户端：只有成交这一路要的几样。 */
function fakeFills() {
  const trades: Trade[] = []
  const mirrored = new Set<string>()
  const ledger = createStore({ version: 0 })
  const execution = createStore({ ledgerSynced: false })
  const add = (id: string, mirror = true) => {
    trades.push({ id, accountId: 'acc', instrument: SYMBOL, kind: 'fill' } as Trade)
    if (mirror) mirrored.add(id)
    ledger.setState((state) => ({ version: state.version + 1 }))
  }
  return {
    ledger: { store: ledger, queryAll: () => trades, isMirroredTrade: (id: string) => mirrored.has(id) },
    execution: { store: execution },
    add,
    sync: (on: boolean) => execution.setState(() => ({ ledgerSynced: on })),
  }
}

function follow(
  controller: ReturnType<typeof createConsoleController>,
  fills = fakeFills(),
  alerts: Pick<AlertMirror, 'onFired'> = alertFeed(),
) {
  const tab = followTabAttention(
    {
      store: controller.store,
      panelAction: controller.panelAction,
      ledger: fills.ledger as never,
      execution: fills.execution as never,
    },
    { sourceOf: (symbol) => (symbol === SYMBOL ? 'src-sim' : null), alerts },
  )
  return { tab, fills }
}

describe('事件源', () => {
  it('告警：镜像报来的新触发点亮同品种的图表与告警面板；订之前的旧触发不算', () => {
    const { controller, chart, alerts, marks } = setup()
    const feed = alertFeed()
    feed.fire([trigger('t0', SYMBOL)])
    const { tab } = follow(controller, fakeFills(), feed)
    expect(marks()).toEqual({})
    feed.fire([trigger('t1', SYMBOL), trigger('t2', 'OTHER.SIM')])
    expect(marks()).toEqual({ [chart]: { alert: 1 }, [alerts]: { alert: 2 } })
    tab.stop()
  })

  it('断线：那个数据源的品种的图表点灯，恢复了撤掉；本机服务断了看品种的全算', () => {
    const { controller, chart, marks } = setup()
    const { tab } = follow(controller)
    tab.connections([{ key: 'src-other', phase: 'down' }])
    expect(marks()).toEqual({})
    tab.connections([{ key: 'src-sim', phase: 'down' }])
    expect(marks()).toEqual({ [chart]: { feed: 1 } })
    tab.connections([{ key: 'src-sim', phase: 'up' }])
    expect(marks()).toEqual({})
    tab.connections([{ key: 'local-service', phase: 'down' }])
    expect(marks()).toEqual({ [chart]: { feed: 1 } })
    tab.stop()
  })

  it('成交：镜像同步好以后新进来的成交点亮订单（成交表、仓位在前面，不记）；第一次同步的历史、导入的不算', () => {
    const { controller, orders, marks } = setup()
    const { tab, fills } = follow(controller)
    fills.add('old')
    fills.sync(true)
    expect(marks()).toEqual({})
    fills.add('imported', false)
    expect(marks()).toEqual({})
    fills.add('f1')
    fills.add('f2')
    expect(marks()).toEqual({ [orders]: { fill: 2 } })
    // 服务换了一份库：从头再数，重新同步进来的不算新成交。
    fills.sync(false)
    fills.add('f3')
    fills.sync(true)
    expect(marks()).toEqual({ [orders]: { fill: 2 } })
    tab.stop()
  })
})

const noop = () => {}
const closed = () => true
const actions: PaneFrameActions = {
  onFocus: noop,
  onChoose: noop,
  onSelectTab: noop,
  onCloseTab: closed,
  onMoveTab: closed,
  onMaximize: noop,
  onClose: closed,
  onRename: noop,
  onReplace: noop,
  onClone: noop,
  onMove: noop,
  onSplit: noop,
  onMerge: noop,
  onOpen: noop,
  onCloseOthers: noop,
  onCloseAll: noop,
  onVerify: noop,
}
const panel = (id: string, title: string) => ({
  id,
  kind: 'dom' as const,
  title,
  symbol: null,
  group: null,
  config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
})

describe('页签上的灯', () => {
  const render = (active: number) =>
    renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <PaneFrame
          widgets={[panel('a', '甲'), panel('b', '乙')]}
          activeWidgetIndex={active}
          position={1}
          catalog={[]}
          focused={false}
          maximized={false}
          canMaximize
          canClose
          canClone
          canMove={{ left: true, right: true, up: false, down: false }}
          canMerge={{ left: false, right: false, up: false, down: false }}
          canOpen
          hasOtherPanes
          attention={{ a: { alert: 1 } }}
          actions={actions}
        />
      </I18nProvider>,
    )

  it('没在前面的页签有事：名字前一颗灯，读屏名字与悬停提示写上是什么事', () => {
    const html = render(1)
    expect(html).toContain('class="k-led warn sm" role="img" aria-label="1 次告警"')
    expect(html).toContain('aria-label="甲（1 次告警）"')
    expect(html).toContain('title="甲（1 次告警）"')
  })

  it('在前面的页签不画灯（看得见就不用提示）', () => {
    const html = render(0)
    expect(html).not.toContain('k-led')
    expect(html).toContain('aria-label="甲"')
  })
})
