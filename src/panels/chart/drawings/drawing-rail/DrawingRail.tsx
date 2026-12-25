// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { ChevronLeft, ChevronRight, Eye, Link, Lock, Magnet as MagnetIcon, PenLine, Star, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Tooltip } from '../../../../ui/Tooltip'
import type { MenuEntry } from '../../../kit/types'
import { CURSOR_GROUP, type DrawingGroup } from '../drawings'
import { ToolIcon } from '../ToolIcon'
import { GroupButton } from './GroupButton'
import type { DrawingRailProps, Magnet } from './rail-contract'
import { RailMenu } from './RailMenu'

const DRAWING_SYNC_LABELS = { off: msg`不同步`, layout: msg`布局内同步`, global: msg`全局同步` } as const

/** 左轨自上而下照 OpenMarket：光标 · 各绘图组 · 测量 · 磁吸 · 保持绘图 · 锁 · 隐藏 · 清除 · 收藏条 · 收起。 */
export function DrawingRail({ groups, state, actions, armed, onArm, cursorExtras, hideMenu }: DrawingRailProps) {
  const { t } = useLingui()
  const [lastUsed, setLastUsed] = useState<Record<string, string>>({})
  if (state.collapsed) {
    return (
      <Tooltip side="right" label={t`展开绘图栏`}>
        <button
          type="button"
          className="kc-rail-restore"
          aria-label={t`展开绘图栏`}
          onClick={() => actions.setCollapsed(false)}
        >
          <ChevronRight />
        </button>
      </Tooltip>
    )
  }
  const hasFavorites = groups.some((g) => g.tools.some((tool) => state.favorites.includes(tool.id)))
  const setFavorites = (items: string[]) => {
    actions.setFavorites(items)
    if (!hasFavorites && !state.favoritesStrip) actions.toggleFavoritesStrip()
  }
  const group = (item: DrawingGroup) => (
    <GroupButton
      key={item.id}
      group={item}
      favorites={state.favorites}
      onFavorites={setFavorites}
      armed={armed}
      onArm={onArm}
      lastUsed={lastUsed[item.id] ?? item.tools[0].id}
      onLastUsed={(tool) => setLastUsed({ ...lastUsed, [item.id]: tool })}
    />
  )
  const { magnet, lockDrawings } = state
  const cursorName = CURSOR_GROUP.tools.find((tool) => tool.id === state.cursor)?.name ?? t`十字线`
  const magnetName = magnet === 'off' ? t`关` : magnet === 'weak' ? t`弱` : t`强`
  const magnets: [Magnet, string][] = [
    ['off', t`关`],
    ['weak', t`弱：靠近才吸`],
    ['strong', t`强：一律吸到 OHLC`],
  ]
  return (
    <nav className="kc-drawing-rail" aria-label={t`绘图栏`}>
      <RailMenu
        label={t`光标：${cursorName}`}
        icon={<ToolIcon id={state.cursor} />}
        entries={[
          ...CURSOR_GROUP.tools.map((tool): MenuEntry => ({
            type: 'item',
            label: tool.name,
            checked: state.cursor === tool.id,
            onSelect: () => {
              actions.setCursor(tool.id)
              onArm(null)
            },
          })),
          ...(cursorExtras.length > 0 ? [{ type: 'separator' } as const, ...cursorExtras] : []),
        ]}
      />
      <span className="kc-rail-sep" />
      {groups.map(group)}
      <span className="kc-rail-spacer" />
      <RailMenu
        label={t`磁吸：${magnetName}`}
        icon={<MagnetIcon />}
        pressed={magnet !== 'off'}
        entries={magnets.map(([id, label]): MenuEntry => ({
          type: 'item',
          label,
          checked: magnet === id,
          onSelect: () => actions.setMagnet(id),
        }))}
      />
      <Tooltip side="right" label={t`保持绘图模式`}>
        <button
          type="button"
          className={`kc-rail-tool${state.keepDrawing ? ' is-on' : ''}`}
          aria-pressed={state.keepDrawing}
          aria-label={t`保持绘图模式`}
          onClick={actions.toggleKeepDrawing}
        >
          <PenLine />
        </button>
      </Tooltip>
      <Tooltip side="right" label={t`锁定全部绘图`}>
        <button
          type="button"
          className={`kc-rail-tool${lockDrawings ? ' is-on' : ''}`}
          aria-pressed={lockDrawings}
          aria-label={t`锁定全部绘图`}
          onClick={actions.toggleLockDrawings}
        >
          <Lock />
        </button>
      </Tooltip>
      <RailMenu label={t`隐藏`} icon={<Eye />} pressed={state.hidden} entries={hideMenu} />
      {/* 同步绘图（照 TradingView 绘图栏 Sync drawings 的三项，#694）：跟着工作区，同一布局的图一起变 */}
      <RailMenu
        label={t`同步绘图：${t(DRAWING_SYNC_LABELS[state.sync])}`}
        icon={<Link />}
        pressed={state.sync !== 'off'}
        entries={(['off', 'layout', 'global'] as const).map((mode): MenuEntry => ({
          type: 'item',
          label: t(DRAWING_SYNC_LABELS[mode]),
          checked: state.sync === mode,
          onSelect: () => actions.setSync(mode),
        }))}
      />
      <RailMenu
        label={t`清除`}
        icon={<Trash2 />}
        entries={[
          {
            type: 'item',
            label: t`删除全部绘图`,
            hint: lockDrawings ? t`已锁定` : String(state.drawings),
            disabled: state.removable === 0 || lockDrawings,
            onSelect: actions.clearDrawings,
          },
          {
            type: 'item',
            label: t`删除全部指标`,
            hint: String(state.layers),
            disabled: state.layers === 0,
            onSelect: actions.clearLayers,
          },
          // 只删指标，比较的品种留着；能不能点也按指标数算（见 context-menu.ts 的 removeDrawingsAndIndicators）。
          {
            type: 'item',
            label: t`删除全部绘图和指标`,
            disabled: (state.removable === 0 || lockDrawings) && state.indicators === 0,
            onSelect: actions.clearAll,
          },
        ]}
      />
      {!hasFavorites ? (
        <RailMenu
          label={t`收藏绘图工具`}
          icon={<Star />}
          entries={groups.map((item): MenuEntry => ({
            type: 'submenu',
            label: item.title(),
            entries: item.tools.map((tool): MenuEntry => ({
              type: 'item',
              icon: <Star />,
              label: tool.name,
              onSelect: () => setFavorites([...state.favorites, tool.id]),
            })),
          }))}
        />
      ) : (
        <Tooltip side="right" label={t`收藏条（在工具菜单里点星收藏）`}>
          <button
            type="button"
            className={`kc-rail-tool${state.favoritesStrip ? ' is-on' : ''}`}
            aria-pressed={state.favoritesStrip}
            aria-label={t`收藏条`}
            onClick={actions.toggleFavoritesStrip}
          >
            <Star />
          </button>
        </Tooltip>
      )}
      <Tooltip side="right" label={t`收起绘图栏`}>
        <button
          type="button"
          className="kc-rail-tool kc-rail-collapse"
          aria-label={t`收起绘图栏`}
          onClick={() => actions.setCollapsed(true)}
        >
          <ChevronLeft />
        </button>
      </Tooltip>
    </nav>
  )
}
