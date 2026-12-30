// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { DrawingRail } from '../../../src/panels/chart/drawings/drawing-rail/DrawingRail'
import type { Armed, DrawingRailState } from '../../../src/panels/chart/drawings/drawing-rail/rail-contract'
import { visibleTools } from '../../../src/panels/chart/drawings/drawings'
import type { MenuEntry } from '../../../src/panels/kit/types'

const GROUPS = visibleTools(false)

/** 图表左边的绘图栏：状态在这一页里，点什么都只改这里，动作记在右边的日志里。 */
export function DrawingRailStory() {
  const [armed, setArmed] = useState<Armed>(null)
  const [log, setLog] = useState<string[]>([])
  const [state, setState] = useState<DrawingRailState>({
    collapsed: false,
    cursor: 'cross',
    magnet: 'off',
    keepDrawing: false,
    lockDrawings: false,
    hidden: false,
    favoritesStrip: false,
    favorites: [],
    sync: 'off',
    drawings: 3,
    removable: 2,
    layers: 2,
    indicators: 1,
  })
  const note = (line: string) => setLog((lines) => [line, ...lines].slice(0, 12))
  const patch = (name: string, next: Partial<DrawingRailState>) => {
    note(name)
    setState((current) => ({ ...current, ...next }))
  }
  const hideMenu: MenuEntry[] = [
    {
      type: 'item',
      label: '隐藏全部绘图',
      checked: state.hidden,
      onSelect: () => patch('hide', { hidden: !state.hidden }),
    },
  ]
  return (
    <div className="kc-wb-row">
      <div className="kc-wb-rail">
        <div className="kc-chart">
          {state.collapsed && (
            <button type="button" onClick={() => patch('setCollapsed', { collapsed: false })}>
              展开绘图栏
            </button>
          )}
          <DrawingRail
            groups={GROUPS}
            state={state}
            armed={armed}
            onArm={(next) => {
              note(`arm ${next ? `${next.tool}${next.sticky ? '（常驻）' : ''}` : '—'}`)
              setArmed(next)
            }}
            cursorExtras={[]}
            hideMenu={hideMenu}
            actions={{
              setCollapsed: (collapsed) => patch('setCollapsed', { collapsed }),
              setCursor: (cursor) => patch(`setCursor ${cursor}`, { cursor }),
              setMagnet: (magnet) => patch(`setMagnet ${magnet}`, { magnet }),
              toggleKeepDrawing: () => patch('toggleKeepDrawing', { keepDrawing: !state.keepDrawing }),
              toggleLockDrawings: () => patch('toggleLockDrawings', { lockDrawings: !state.lockDrawings }),
              toggleFavoritesStrip: () => patch('toggleFavoritesStrip', { favoritesStrip: !state.favoritesStrip }),
              setFavorites: (favorites) => patch('setFavorites', { favorites }),
              setSync: (sync) => patch(`setSync ${sync}`, { sync }),
              clearDrawings: () => patch('clearDrawings', { drawings: 0, removable: 0 }),
              clearLayers: () => patch('clearLayers', { layers: 0, indicators: 0 }),
              clearAll: () => patch('clearAll', { drawings: 0, removable: 0, indicators: 0 }),
            }}
          />
        </div>
      </div>
      <pre className="kc-wb-log" aria-label="动作日志">
        {log.join('\n')}
      </pre>
    </div>
  )
}
