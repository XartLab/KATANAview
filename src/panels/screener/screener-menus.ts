// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { resolveColumns } from '../kit/config'
import type { PanelHost } from '../kit/host'
import type { Screen } from '../kit/screens'
import type { MenuEntry, PanelContext } from '../kit/types'
import { COLUMN_SETS, columnSetLabel, fieldLabel, presetScreens, SCREENER_FIELDS } from './screener-model'
import { applyState, columnActions, currentState } from './screener-state'

// 筛选器工具条的菜单项：方案菜单（照 TradingView 的 Screens 菜单：保存、另存为、重命名、复制、删除、预设）、列组合、自动刷新。
// 工具条上的按钮与放不下时的 ⋮ 菜单用同一份。

/** 面板现在用的那份方案；设置里记的 id 找不到（被删了）就是没有。 */
export const activeScreen = (screens: readonly Screen[], ctx: PanelContext): Screen | undefined =>
  screens.find((screen) => screen.id === ctx.settings.screen)

export function screenEntries(ctx: PanelContext, host: PanelHost, screens: readonly Screen[]): MenuEntry[] {
  const active = activeScreen(screens, ctx)
  const select = (screen: Screen) => {
    ctx.dispatch({ type: 'set', key: 'screen', value: screen.id })
    applyState(ctx, screen)
  }
  const run = (result: { ok: boolean; message?: string; id?: string }) => {
    if (result.ok && result.id) ctx.dispatch({ type: 'set', key: 'screen', value: result.id })
  }
  return [
    {
      type: 'item',
      label: t`保存`,
      // 还没存过的先起名字（同「另存为」）。
      onSelect: () =>
        active
          ? run(host.screenAction({ type: 'update', id: active.id, state: currentState(ctx) }))
          : ctx.openPanelDialog('screenName', { mode: 'create' }),
    },
    { type: 'item', label: t`另存为…`, onSelect: () => ctx.openPanelDialog('screenName', { mode: 'create' }) },
    {
      type: 'item',
      label: t`重命名…`,
      disabled: !active,
      onSelect: () => ctx.openPanelDialog('screenName', { mode: 'rename' }),
    },
    {
      type: 'item',
      label: t`复制`,
      disabled: !active,
      onSelect: () => active && run(host.screenAction({ type: 'duplicate', id: active.id })),
    },
    {
      type: 'item',
      label: t`删除`,
      disabled: !active,
      onSelect: () => {
        if (!active) return
        host.screenAction({ type: 'remove', id: active.id })
        ctx.dispatch({ type: 'set', key: 'screen', value: '' })
      },
    },
    ...(screens.length ? [{ type: 'separator' } as const] : []),
    ...screens.map((screen): MenuEntry => ({
      type: 'item',
      label: screen.name,
      checked: screen.id === active?.id,
      onSelect: () => select(screen),
    })),
    { type: 'separator' },
    {
      type: 'submenu',
      label: t`预设方案`,
      entries: presetScreens().map((preset): MenuEntry => ({
        type: 'item',
        label: preset.name,
        onSelect: () => {
          ctx.dispatch({ type: 'set', key: 'screen', value: '' })
          applyState(ctx, preset.state)
        },
      })),
    },
  ]
}

export function columnEntries(ctx: PanelContext): MenuEntry[] {
  const resolved = resolveColumns(ctx.spec.columns, ctx.instance.config.columns)
  const visible = (id: string) => resolved.find((column) => column.id === id)?.visible ?? false
  return [
    ...COLUMN_SETS.map((set): MenuEntry => ({
      type: 'item',
      label: columnSetLabel(set.id),
      onSelect: () => {
        for (const action of columnActions(set.columns)) ctx.dispatch(action)
      },
    })),
    { type: 'separator' },
    ...SCREENER_FIELDS.filter((field) => field.id !== 'symbol').map((field): MenuEntry => ({
      type: 'item',
      label: fieldLabel(field.id),
      checked: visible(field.id),
      onSelect: () => ctx.dispatch({ type: 'column', id: field.id, visible: !visible(field.id) }),
    })),
  ]
}

/** 自动刷新的档位（照 TradingView：10 秒、1 分钟、不刷新）。 */
export const REFRESH_OPTIONS = ['10', '60', 'off'] as const
export const refreshLabel = (value: unknown): string =>
  value === '10' ? t`10 秒` : value === '60' ? t`1 分钟` : t`不刷新`

const REFRESH_MS: Record<string, number> = { '10': 10_000, '60': 60_000 }
/** 屏幕自己的刷新间隔（毫秒）；设置里把屏幕的自动刷新关了（auto 为假）或选了不刷新是 null。 */
export const refreshInterval = (value: unknown, auto: boolean): number | null =>
  auto ? (REFRESH_MS[String(value)] ?? null) : null

export const refreshEntries = (ctx: PanelContext): MenuEntry[] =>
  REFRESH_OPTIONS.map((value) => ({
    type: 'item',
    label: refreshLabel(value),
    checked: ctx.settings.refresh === value,
    onSelect: () => ctx.dispatch({ type: 'set', key: 'refresh', value }),
  }))
