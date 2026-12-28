// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { heldDiffers, mergeIncoming, mergeOutgoing } from './archive-merge'
import { emptyLayout, DEFAULT_SYNC, WORKSPACE_VERSION, type ConsoleWorkspace, type WorkspaceState } from '../model'

const workspace = (id: string, name = id, extra: Partial<ConsoleWorkspace> = {}): ConsoleWorkspace => ({
  id,
  name,
  market: 'all',
  layout: emptyLayout(),
  pinned: [],
  sync: { ...DEFAULT_SYNC },
  ...extra,
})
const state = (active: string, ...workspaces: ConsoleWorkspace[]): WorkspaceState => ({
  version: WORKSPACE_VERSION,
  activeWorkspaceId: active,
  workspaces,
})
const ids = (value: WorkspaceState) => value.workspaces.map((item) => item.id)
const withPinned = (item: ConsoleWorkspace, pinned: ConsoleWorkspace['pinned']): ConsoleWorkspace => ({
  ...item,
  pinned,
})

describe('收到别的窗口的存档', () => {
  it('别的工作区照收，本窗口持有的以本地为准', () => {
    const a = workspace('a')
    const aLocal = withPinned(a, ['chart'])
    const b = workspace('b')
    const bTheirs = withPinned(b, ['dom'])
    const local = state('a', aLocal, b)
    const received = state('b', a, bTheirs)
    const merged = mergeIncoming(local, received, new Set(['a']))
    expect(merged.workspaces[0]).toBe(aLocal)
    expect(merged.workspaces[1]).toBe(bTheirs)
    // 窗口在看的还是自己的 a，不被存档里「最近切到 b」带走。
    expect(merged.activeWorkspaceId).toBe('a')
  })

  it('别的窗口新建、删除、改名、排序的，照常跟上', () => {
    const local = state('a', workspace('a'), workspace('b'), workspace('c'))
    const received = state('a', workspace('d'), workspace('a'), workspace('c', '改过名'))
    const merged = mergeIncoming(local, received, new Set(['a']))
    expect(ids(merged)).toEqual(['d', 'a', 'c'])
    expect(merged.workspaces[2].name).toBe('改过名')
  })

  it('持有的工作区被别的窗口改了名：名字取收到的，内容仍是本地的', () => {
    const aLocal = withPinned(workspace('a'), ['chart'])
    const merged = mergeIncoming(state('a', aLocal), state('a', workspace('a', '新名字')), new Set(['a']))
    expect(merged.workspaces[0]).toMatchObject({ name: '新名字', pinned: ['chart'] })
  })

  it('持有的工作区收到的存档里没有：留着，按本地位置放回去', () => {
    const local = state('b', workspace('a'), workspace('b'), workspace('c'))
    const merged = mergeIncoming(local, state('c', workspace('a'), workspace('c')), new Set(['b']))
    expect(ids(merged)).toEqual(['a', 'b', 'c'])
    expect(merged.activeWorkspaceId).toBe('b')
  })

  it('本地当前的工作区不在结果里时，落到收到的当前工作区', () => {
    const merged = mergeIncoming(state('x', workspace('x'), workspace('a')), state('a', workspace('a')), new Set())
    expect(merged.activeWorkspaceId).toBe('a')
  })
})

describe('写存档', () => {
  it('只把这次改了的工作区放到最新存档上，别的窗口刚写的不被盖掉', () => {
    const a = workspace('a')
    const b = workspace('b')
    const previous = state('a', a, b)
    const aNext = withPinned(a, ['chart'])
    // 存储里已经有别的窗口写的 b（本窗口还没收到）。
    const bTheirs = withPinned(b, ['dom'])
    const written = mergeOutgoing(state('b', a, bTheirs), previous, state('a', aNext, b))
    expect(written.workspaces[0]).toBe(aNext)
    expect(written.workspaces[1]).toBe(bTheirs)
    // 本窗口没切工作区，存档里「最近切到」的还是别的窗口写的 b。
    expect(written.activeWorkspaceId).toBe('b')
  })

  it('本地删除的从最新存档里删掉；别的窗口新建的留着', () => {
    const a = workspace('a')
    const b = workspace('b')
    const written = mergeOutgoing(state('a', a, b, workspace('c')), state('a', a, b), state('a', a))
    expect(ids(written)).toEqual(['a', 'c'])
  })

  it('本地新建的追加在最后，并成为存档里的当前工作区', () => {
    const a = workspace('a')
    const written = mergeOutgoing(state('a', a, workspace('x')), state('a', a), state('n', a, workspace('n')))
    expect(ids(written)).toEqual(['a', 'x', 'n'])
    expect(written.activeWorkspaceId).toBe('n')
  })

  it('本地调了顺序才按本地排，别的窗口新加的排在后面', () => {
    const [a, b, c] = [workspace('a'), workspace('b'), workspace('c')]
    const written = mergeOutgoing(state('a', a, b, c, workspace('x')), state('a', a, b, c), state('a', c, a, b))
    expect(ids(written)).toEqual(['c', 'a', 'b', 'x'])
  })

  it('没有别的窗口的存档（读不出来）就写本地的', () => {
    const next = state('a', workspace('a'))
    expect(mergeOutgoing(null, state('a', workspace('a')), next)).toBe(next)
  })
})

describe('收到的存档里本窗口持有的不是本地的样子', () => {
  it('内容不同才算不同；名字不同、键的顺序不同都不算', () => {
    const a = workspace('a')
    const held = new Set(['a'])
    expect(heldDiffers(state('a', a), state('a', workspace('a', '改名')), held)).toBe(false)
    expect(heldDiffers(state('a', withPinned(a, ['chart'])), state('a', a), held)).toBe(true)
    expect(heldDiffers(state('a', a), state('b', workspace('b')), held)).toBe(true)
    expect(heldDiffers(state('a', a, workspace('b')), state('a', a, withPinned(workspace('b'), ['dom'])), held)).toBe(
      false,
    )
  })
})
