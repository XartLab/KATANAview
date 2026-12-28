// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import type { LocalServiceState } from '../connections/service/local-service'
import type { ServiceLinkState } from '../connections/service/service-link'
import { activateLocale } from '../i18n/i18n'
import type { ConsoleWorkspace } from '../workspace/model'
import {
  addressOf,
  createEnterGuard,
  defaultGateWorkspace,
  describeGate,
  gateStage,
  gateWorkspaces,
  moveGateSelection,
  selectedGateWorkspace,
} from './gate-model'

const UP_LINK: ServiceLinkState = { status: 'up', version: '1.2.3' }
const URL = 'http://127.0.0.1:7731'

describe('开屏页：本机服务状态 → 面板怎么写、鱼演哪一出', () => {
  // 文案走 lingui，要先定语言；这些断言写的是源语言（简体中文）。
  beforeAll(() => activateLocale('zh-CN'))

  it('正在找：一句话、没有读数、鱼演检查中的心跳', () => {
    const view = describeGate({ status: 'checking' }, { status: 'idle' }, null)
    expect(view).toMatchObject({ kind: 'checking', mood: 'checking', led: 'on', title: '正在找本机服务', retry: false })
    expect(view.readout).toBeNull()
    expect(view.command).toBeNull()
  })

  it('已连接：绿灯、地址与延迟两格读数、鱼游近绕圈', () => {
    const view = describeGate({ status: 'connected', version: '1.2.3', latencyMs: 12.4 }, UP_LINK, URL)
    expect(view).toMatchObject({ kind: 'connected', mood: 'connected', led: 'ok', title: '已连接本机服务' })
    expect(view.readout).toEqual({ address: '127.0.0.1:7731', latencyMs: 12.4 })
    expect(view.retry).toBe(false)
  })

  it('中途断了：「本机服务断了」加原因，给重试与怎么再起服务，鱼沉底聚拢', () => {
    const state: LocalServiceState = { status: 'disconnected', message: '本机服务已退出', wasConnected: true }
    const view = describeGate(state, { status: 'idle' }, null)
    expect(view).toMatchObject({ kind: 'disconnected', mood: 'disconnected', led: 'danger', title: '本机服务断了' })
    expect(view.detail).toBe('本机服务已退出')
    expect(view.retry).toBe(true)
    expect(view.command).toBe('katana-console')
    expect(view.readout).toBeNull()
  })

  it('从没连上过：同样沉底聚拢，但说「连不上」、灯是黄的', () => {
    const state: LocalServiceState = { status: 'disconnected', message: '连不上本机服务', wasConnected: false }
    expect(describeGate(state, { status: 'idle' }, null)).toMatchObject({
      kind: 'disconnected',
      mood: 'disconnected',
      led: 'warn',
      title: '连不上本机服务',
      retry: true,
    })
  })

  it('401 没登记：靠连接层的标记认，不看 message 的字；不是故障，鱼平常游，给命令不给重试', () => {
    const state: LocalServiceState = {
      status: 'disconnected',
      message: '随便一句什么，不含「登记」二字',
      wasConnected: false,
      unregistered: true,
    }
    const view = describeGate(state, { status: 'idle' }, null)
    expect(view).toMatchObject({
      kind: 'unregistered',
      mood: 'unregistered',
      title: '这个浏览器还没登记',
      retry: false,
    })
    expect(view.command).toBe('katana-console')
    // 同样的 message 没有标记就是普通断开：证明认的是标记。
    expect(describeGate({ ...state, unregistered: undefined }, { status: 'idle' }, null).kind).toBe('disconnected')
  })

  it('没有本机服务：空态、下载与启动说明，鱼平常游', () => {
    const view = describeGate({ status: 'absent' }, { status: 'idle' }, null)
    expect(view).toMatchObject({ kind: 'absent', mood: 'absent', led: 'off', title: '没有本机服务', retry: false })
    expect(view.readout).toBeNull()
  })

  it('链路版本不符：服务连着但行情通道说对不上，写出原因，鱼平常游，读数照给', () => {
    const link: ServiceLinkState = { status: 'incompatible', message: '服务 5，界面 4' }
    const view = describeGate({ status: 'connected', version: '1.2.3', latencyMs: 3 }, link, URL)
    expect(view).toMatchObject({ kind: 'incompatible', mood: 'absent', led: 'danger', detail: '服务 5，界面 4' })
    expect(view.readout?.address).toBe('127.0.0.1:7731')
  })

  it('地址只留 主机:端口', () => {
    expect(addressOf('http://127.0.0.1:7731/')).toBe('127.0.0.1:7731')
  })
})

describe('开屏页的工作区列表（#1351）', () => {
  const ws = (id: string, openedAt?: number) =>
    ({ id, ...(openedAt === undefined ? {} : { openedAt }) }) as ConsoleWorkspace
  // 当前的是 b；其余按上次打开的时刻新的在前：d（30）、a（20）、c（没打开过）。
  const state = { activeWorkspaceId: 'b', workspaces: [ws('a', 20), ws('b', 10), ws('c'), ws('d', 30)] }
  const ids = (rows: ReturnType<typeof gateWorkspaces>) => rows.map((row) => row.workspace.id)

  it('排序跟 freeWorkspaceId 同一个「最近」口径：当前的最前，其余按上次打开新的在前；占着的照样列、标出来', () => {
    const rows = gateWorkspaces(state, new Set(['d']))
    expect(ids(rows)).toEqual(['b', 'd', 'a', 'c'])
    expect(rows.map((row) => row.taken)).toEqual([false, true, false, false])
  })

  // 「功能不在就会失败」：把 defaultGateWorkspace 换成总选第一行（不跳过被占着的），第二条立刻红。
  it('默认选中最近一个没被占着的；全被占着是 null（回车照旧由路由挑）', () => {
    expect(defaultGateWorkspace(gateWorkspaces(state, new Set()))).toBe('b')
    expect(defaultGateWorkspace(gateWorkspaces(state, new Set(['b', 'd'])))).toBe('a')
    expect(defaultGateWorkspace(gateWorkspaces(state, new Set(['a', 'b', 'c', 'd'])))).toBeNull()
    expect(defaultGateWorkspace([])).toBeNull()
  })

  it('挑过的还在就选它（占着也选着），不在了回到默认；方向键到头停住，没选时下键第一行、上键最后一行', () => {
    const rows = gateWorkspaces(state, new Set(['d']))
    expect(selectedGateWorkspace(rows, null)).toBe('b')
    expect(selectedGateWorkspace(rows, 'd')).toBe('d')
    expect(selectedGateWorkspace(rows, 'gone')).toBe('b')
    expect(moveGateSelection(rows, 'b', 1)).toBe('d')
    expect(moveGateSelection(rows, 'd', 1)).toBe('a')
    expect(moveGateSelection(rows, 'c', 1)).toBe('c')
    expect(moveGateSelection(rows, 'b', -1)).toBe('b')
    expect(moveGateSelection(rows, null, 1)).toBe('b')
    expect(moveGateSelection(rows, null, -1)).toBe('c')
    expect(moveGateSelection([], null, 1)).toBeNull()
  })
})

describe('开屏页的去向：三态（#2353）', () => {
  const base = { kind: 'connected', ready: true, hasNews: false, allKnown: true, enterFailed: false } as const

  // 「功能不在就会失败」：把 connected 且 ready 且没事改成 'handover' 或 'wait'，第一条立刻红。
  it('服务正常、数读回来了、没事：直接进工作区；有事：交班清单', () => {
    expect(gateStage(base)).toBe('enter')
    expect(gateStage({ ...base, hasNews: true })).toBe('handover')
  })

  it('服务正常但数还没读回来：先等，不能因为「还没有」就当没事放人进去', () => {
    expect(gateStage({ ...base, ready: false })).toBe('wait')
    expect(gateStage({ ...base, ready: false, hasNews: true })).toBe('wait')
  })

  // 审查 #2359：读不回来 ≠ 没事。把 `|| !allKnown` 去掉，这一条红。
  it('有一类没读到（读失败、超预算）：停在交班页，不放人直接进工作区', () => {
    expect(gateStage({ ...base, allKnown: false })).toBe('handover')
    expect(gateStage({ ...base, allKnown: false, hasNews: true })).toBe('handover')
  })

  it('还在找服务：等', () => {
    expect(gateStage({ ...base, kind: 'checking' })).toBe('wait')
  })

  it('服务没连上 / 没有 / 没登记 / 版本不对：保持连接诊断，有没有事都一样', () => {
    for (const kind of ['disconnected', 'unregistered', 'absent', 'incompatible'] as const) {
      expect(gateStage({ ...base, kind })).toBe('diagnose')
      expect(gateStage({ ...base, kind, hasNews: true })).toBe('diagnose')
      expect(gateStage({ ...base, kind, ready: false, allKnown: false })).toBe('diagnose')
    }
  })

  // 审查 #2359：进不去要退回来、露出按钮。
  it('自动进工作区没成：退回交班页（有按钮、回车可用）；诊断页本来就有按钮，不变', () => {
    expect(gateStage({ ...base, enterFailed: true })).toBe('handover')
    expect(gateStage({ ...base, ready: false, enterFailed: true })).toBe('handover')
    expect(gateStage({ ...base, kind: 'disconnected', enterFailed: true })).toBe('diagnose')
  })
})

describe('进工作区的闸（#2353 审查）', () => {
  it('进入成功回 ok；start 在进入之前调一次', async () => {
    const guard = createEnterGuard()
    const log: string[] = []
    const outcome = await guard(
      () => void log.push('enter'),
      () => void log.push('start'),
    )
    expect(outcome).toEqual({ ok: true })
    expect(log).toEqual(['start', 'enter'])
  })

  it('进入抛错（路由、挑工作区失败）：不往外抛，回原因；之后还能再进', async () => {
    const guard = createEnterGuard()
    expect(
      await guard(() => {
        throw new Error('freeWorkspaceId 失败')
      }),
    ).toEqual({ ok: false, message: 'freeWorkspaceId 失败' })
    expect(await guard(() => Promise.reject('字符串原因'))).toEqual({ ok: false, message: '字符串原因' })
    expect(await guard(() => undefined)).toEqual({ ok: true })
  })

  // 把 busy 判断去掉，start 会被调两次、第二次留下请求：这一条红。
  it('正在进入时再点：没开始（回 null），start 不调，不留请求', async () => {
    const guard = createEnterGuard()
    let release = () => {}
    const slow = guard(() => new Promise<void>((resolve) => (release = resolve)))
    let started = false
    expect(
      await guard(
        () => undefined,
        () => (started = true),
      ),
    ).toBeNull()
    expect(started).toBe(false)
    release()
    expect(await slow).toEqual({ ok: true })
    expect(await guard(() => undefined)).toEqual({ ok: true })
  })
})

describe('开屏页文案的英文', () => {
  beforeAll(() => activateLocale('en'))
  afterAll(() => activateLocale('zh-CN'))

  it('有英文译文，不是中文原样', () => {
    const view = describeGate({ status: 'disconnected', message: 'x', wasConnected: true }, { status: 'idle' }, null)
    expect(view.title).toBe('Local service disconnected')
  })
})
