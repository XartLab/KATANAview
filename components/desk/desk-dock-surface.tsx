'use client'

import { useCallback, useEffect, useRef } from 'react'
import {
  DockviewReact,
  type DockviewReadyEvent,
  type IDockviewPanelProps,
  type DockviewApi,
} from 'dockview-react'
import { PanelRegistry } from '@/lib/panel-sdk/registry'
import type { PanelParams } from '@/lib/panel-sdk/types'
import { getPreset } from '@/lib/desk/presets'

/** dockview 主题：桥接到我们的 M3 token 体系（.dockview-theme-kd 在 terminal.css 定义） */
const KD_THEME = {
  name: 'kd',
  className: 'dockview-theme-kd',
  colorScheme: 'dark' as const,
}

/**
 * 单个 dockview 面板宿主：解析注册表组件，把 dockview 面板 props
 * 收敛为我们的 PanelComponentProps 契约（params/setParams/setTitle/panelId）。
 */
function PanelHost(props: IDockviewPanelProps) {
  const type = props.params?.panelType as string | undefined
  const def = type ? PanelRegistry.get(type) : undefined

  if (!def) {
    return (
      <div className="dk-body dk-empty">
        未知面板类型：{String(type)}
      </div>
    )
  }

  const Comp = def.component
  const params = (props.params ?? {}) as PanelParams

  const setParams = (patch: PanelParams) => {
    props.api.updateParameters({ ...props.params, ...patch })
  }
  const setTitle = (title: string) => props.api.setTitle(title)

  return (
    <div className="panel-host">
      <Comp
        params={params}
        setParams={setParams}
        setTitle={setTitle}
        panelId={props.api.id}
      />
    </div>
  )
}

const components = { default: PanelHost }

const LAYOUT_KEY = 'kd-desk-layout'

export function DeskDockSurface({
  deskId,
  onApiReady,
}: {
  deskId: string
  onApiReady?: (api: DockviewApi) => void
}) {
  const apiRef = useRef<DockviewApi | null>(null)

  const buildPreset = useCallback((api: DockviewApi, id: string) => {
    api.clear()
    const preset = getPreset(id)
    for (const p of preset.panels) {
      const def = PanelRegistry.get(p.type)
      api.addPanel({
        id: p.id,
        component: 'default',
        title: p.title ?? def?.title ?? p.id,
        params: { panelType: p.type, ...(p.params ?? {}) },
        position: p.position
          ? {
              referencePanel: p.position.referencePanel,
              direction: p.position.direction,
            }
          : undefined,
      })
    }
  }, [])

  const restoreOrBuild = useCallback(
    (api: DockviewApi, id: string) => {
      let restored = false
      try {
        const raw = localStorage.getItem(`${LAYOUT_KEY}:${id}`)
        if (raw) {
          api.fromJSON(JSON.parse(raw))
          restored = true
        }
      } catch {
        restored = false
      }
      if (!restored) buildPreset(api, id)
    },
    [buildPreset],
  )

  const onReady = useCallback(
    (event: DockviewReadyEvent) => {
      const api = event.api
      apiRef.current = api
      restoreOrBuild(api, deskId)

      api.onDidLayoutChange(() => {
        try {
          localStorage.setItem(
            `${LAYOUT_KEY}:${deskId}`,
            JSON.stringify(api.toJSON()),
          )
        } catch {
          /* ignore quota */
        }
      })

      onApiReady?.(api)
    },
    [deskId, restoreOrBuild, onApiReady],
  )

  // 切换 desk 时重建/恢复布局
  useEffect(() => {
    const api = apiRef.current
    if (!api) return
    restoreOrBuild(api, deskId)
  }, [deskId, restoreOrBuild])

  return (
    <DockviewReact
      className="desk-dockview"
      components={components}
      onReady={onReady}
      theme={KD_THEME}
    />
  )
}
