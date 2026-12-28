// SPDX-License-Identifier: AGPL-3.0-only
import { useContext, useLayoutEffect, useSyncExternalStore } from 'react'
import type { Trip } from '@katanaview/ledger'
import type { EngineFill, EngineOrder, EnginePosition } from '@katanaview/market/wire/engine'
import { PanelHostContext, type PanelHost } from '../host'
import type { PanelContext } from '../types'

export type InstanceFocus = {
  selected: {
    id: string
    account: string
    positions: readonly EnginePosition[]
    orders: readonly (EngineOrder & { ledgerId?: string })[]
    fills: readonly EngineFill[]
    rawQuantitySymbols?: readonly string[]
  } | null
  symbol: string | null
  reviewKey?: string
  trips?: readonly Trip[]
}

// undefined 表示普通图表。运行中心仍在、但快照过期或实例已消失时保留 null，禁止退回全账户。
type Focus = InstanceFocus | null
type Context = Pick<PanelContext, 'workspaceId'> & { instance: Pick<PanelContext['instance'], 'group'> }
type Publisher = { focus: Focus }
const groups = new WeakMap<PanelHost, Map<string, Set<Publisher>>>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const keyOf = (ctx: Context) =>
  ctx.instance?.group == null ? null : JSON.stringify([ctx.workspaceId, ctx.instance.group])

export function publishInstanceFocus(host: PanelHost, ctx: Context, focus: Focus) {
  const key = keyOf(ctx)
  if (key === null) return
  const workspace = groups.get(host) ?? new Map<string, Set<Publisher>>()
  groups.set(host, workspace)
  const publishers = workspace.get(key) ?? new Set<Publisher>()
  workspace.set(key, publishers)
  const publisher = { focus }
  publishers.add(publisher)
  for (const listener of listeners) listener()
  return () => {
    if (!publishers.delete(publisher)) return
    if (publishers.size === 0) workspace.delete(key)
    for (const listener of listeners) listener()
  }
}

export function usePublishInstanceFocus(ctx: PanelContext, focus: Focus | undefined) {
  const host = useContext(PanelHostContext)
  const { workspaceId } = ctx
  const group = ctx.instance?.group
  useLayoutEffect(() => {
    if (host && focus !== undefined) return publishInstanceFocus(host, { workspaceId, instance: { group } }, focus)
  }, [host, workspaceId, group, focus])
}

export function instanceFocus(host: PanelHost, ctx: Context) {
  const key = keyOf(ctx)
  const publishers = key === null ? undefined : groups.get(host)?.get(key)
  if (!publishers) return undefined
  // 多个运行中心同时占用一组时，图表不能猜用户选的是哪一个。
  return publishers.size === 1 ? (publishers.values().next().value?.focus ?? null) : null
}

export function useInstanceFocus(host: PanelHost, ctx: PanelContext) {
  return useSyncExternalStore(
    subscribe,
    () => instanceFocus(host, ctx),
    () => undefined,
  )
}
