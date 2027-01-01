// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/SettingsDialog.tsx 改写，取自 28b5ede（2026-10-22）。
// 画图设置窗：标题（可改名）、页签（输入 / 样式 / 文字 / 坐标 / 可见性，哪些页见 settings-tabs）、页、脚注（模板、取消、确定）。
// 照抄：改样式时同时记下这种工具的默认；「取消」把绘图和这种工具的默认都退回打开时的样子，「确定」、关闭键、Esc、点外面都保留改动；
// 套用模板 / 恢复默认走 #1054 的模板存储；改名留空保持原名，改回工具名就清掉 name。
// 改动：1. 打开方式是 ctx.openPanelDialog('drawingSettings', { id, tab? })，编辑条的齿轮、对象树和双击都走它；2. 改名的铅笔放在标题栏右边（对话框用 ConsoleDialog，标题不能换成输入框）；
// 3. 外观是我们的（styles/drawing-settings.css）；4. 仓位的货币单位 OpenTrader 查品种信息，这里没有对应的查询，写「现金」。

import { factoryStyleFor, type Drawing, type DrawingStyle } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Pencil } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import '../../../styles/drawing-settings.css'
import { Button } from '../../../ui/Button'
import { ConsoleDialog } from '../../../ui/ConsoleDialog'
import { IconButton } from '../../../ui/IconButton'
import { TextInput } from '../../../ui/TextInput'
import type { DrawingTemplate } from '../../kit/drawing/drawing-tools'
import { usePanelHost } from '../../kit/host'
import type { PanelDialogProps } from '../../kit/types'
import { drawingLayers, liveDrawings, updateDrawing } from './chart-drawings'
import { CoordinatesTab } from './drawing-settings/CoordinatesTab'
import { InputsTab } from './drawing-settings/InputsTab'
import type { Tab } from './drawing-settings/kind-config'
import { SettingsContext, type SettingsCx } from './drawing-settings/settings-context'
import { firstTab, settingsTabs } from './drawing-settings/settings-tabs'
import { StyleTab } from './drawing-settings/StyleTab'
import { TextTab } from './drawing-settings/TextTab'
import { VisibilityTab } from './drawing-settings/VisibilityTab'
import { drawingName } from '../object-rows'
import { TemplateNameDialog } from '../appearance/TemplateNameDialog'
import { TemplatesMenu } from '../appearance/TemplatesMenu'
import { useLiveDrawings } from '../use-publish-objects'

/** 打开设置窗的参数：哪个绘图，落在哪一页（右键菜单的「按周期显示…」落在可见性）。 */
export type DrawingSettingsParams = { id: string; tab?: Tab }

const isParams = (value: unknown): value is DrawingSettingsParams =>
  typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'string'

export function DrawingSettingsDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  if (!open || !isParams(params)) return null
  return <Settings key={params.id} panel={ctx.instance.id} request={params} onClose={onClose} />
}

function Settings({ panel, request, onClose }: { panel: string; request: DrawingSettingsParams; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const drawings = useLiveDrawings(panel)
  const drawing = drawings.find((item) => item.id === request.id)
  // 打开时的样子：取消用它退回去。
  const [opened] = useState(() => structuredClone(drawing))
  const [openedDefault] = useState(() => host.store.get().prefs.drawingTools.kindDefaults[drawing?.kind ?? ''])
  const templates = useSelector(host.store, (state) => state.prefs.drawingTools.templates[drawing?.kind ?? '']) ?? []
  const [tab, setTab] = useState<Tab | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [naming, setNaming] = useState<{ style: DrawingStyle; text?: string } | null>(null)
  // 绘图没了（在别处删了）就关。
  useEffect(() => {
    if (!drawing) onClose()
  }, [drawing, onClose])

  const cx = useMemo<SettingsCx | null>(() => {
    if (!drawing) return null
    const latest = () => (liveDrawings(panel).find((item) => item.id === request.id) ?? drawing) as Drawing
    const coords = drawingLayers.get(panel)?.coords() ?? null
    const pip = coords?.pipSize() ?? 0.01
    return {
      drawing,
      kind: drawing.kind,
      coords,
      pip,
      priceDigits: Math.max(0, Math.min(8, Math.round(-Math.log10(pip)))),
      moneyUnit: '',
      onUpdate: (next) => updateDrawing(panel, next),
      patchStyle: (patch) => {
        const current = latest()
        const style = { ...current.style, ...patch }
        host.drawingToolsAction({ type: 'saveKindDefault', kind: current.kind, style })
        updateDrawing(panel, { ...current, style } as Drawing)
      },
    }
  }, [drawing, host, panel, request.id])

  if (!drawing || !cx || !opened) return null
  const tabs = settingsTabs(drawing)
  const active = tab && tabs.includes(tab) ? tab : firstTab(tabs, request.tab)
  const tabNames: Record<Tab, string> = {
    Inputs: t`输入`,
    Style: t`样式`,
    Text: t`文字`,
    Coordinates: t`坐标`,
    Visibility: t`可见性`,
  }
  const name = drawingName(drawing)

  const cancel = () => {
    if (openedDefault) host.drawingToolsAction({ type: 'saveKindDefault', kind: opened.kind, style: openedDefault })
    else host.drawingToolsAction({ type: 'clearKindDefault', kind: opened.kind })
    updateDrawing(panel, opened)
    onClose()
  }
  const endRename = (value: string) => {
    setRenaming(false)
    const next = value.trim()
    if (!next || next === name) return
    updateDrawing(panel, { ...drawing, name: next !== drawingName({ ...drawing, name: undefined }) ? next : undefined })
  }
  const remember = (style: DrawingStyle) =>
    host.drawingToolsAction({ type: 'saveKindDefault', kind: drawing.kind, style })
  const applyTemplate = (template: DrawingTemplate) => {
    const style = { ...factoryStyleFor(drawing.kind), ...template.style }
    remember(style)
    updateDrawing(panel, {
      ...drawing,
      style,
      ...(template.text !== undefined ? { text: template.text } : {}),
    } as Drawing)
  }
  const applyDefault = () => {
    host.drawingToolsAction({ type: 'clearKindDefault', kind: drawing.kind })
    updateDrawing(panel, { ...drawing, style: factoryStyleFor(drawing.kind) } as Drawing)
  }

  return (
    <SettingsContext.Provider value={cx}>
      <ConsoleDialog
        open
        plain
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        title={name}
        meta={
          renaming ? (
            <TextInput
              size="sm"
              autoFocus
              aria-label={t`绘图名字`}
              defaultValue={name}
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') endRename(event.currentTarget.value)
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  setRenaming(false)
                }
              }}
              onBlur={(event) => endRename(event.currentTarget.value)}
            />
          ) : (
            <IconButton label={t`重命名`} onClick={() => setRenaming(true)}>
              <Pencil />
            </IconButton>
          )
        }
        description={t`改这个绘图的样式、文字、坐标和按周期显示。`}
        width={520}
        height={620}
        footer={
          <>
            <TemplatesMenu
              dialog
              templates={templates}
              onSave={() => setNaming({ style: drawing.style, text: drawing.text })}
              onApply={applyTemplate}
              onApplyDefault={applyDefault}
              onSaveDefault={() => remember(drawing.style)}
              onDelete={(templateName) =>
                host.drawingToolsAction({ type: 'deleteTemplate', kind: drawing.kind, name: templateName })
              }
            />
            <span className="k-spacer" />
            <Button onClick={cancel}>{t`取消`}</Button>
            <Button variant="primary" onClick={onClose}>
              {t`确定`}
            </Button>
          </>
        }
      >
        <div role="tablist" aria-label={t`设置页`} className="kc-ds-tabs">
          {tabs.map((item, index) => (
            <Button
              variant="ghost"
              key={item}
              role="tab"
              id={`kc-ds-tab-${item}`}
              aria-selected={item === active}
              aria-controls="kc-ds-panel"
              tabIndex={item === active ? 0 : -1}
              className="kc-dock-tab"
              onClick={() => setTab(item)}
              onKeyDown={(event) => {
                const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
                if (!step) return
                const next = tabs[(index + step + tabs.length) % tabs.length]
                setTab(next)
                document.getElementById(`kc-ds-tab-${next}`)?.focus()
              }}
            >
              {tabNames[item]}
            </Button>
          ))}
        </div>
        <div id="kc-ds-panel" role="tabpanel" aria-labelledby={`kc-ds-tab-${active}`} className="k-dlg-body kc-ds-body">
          {active === 'Inputs' && <InputsTab />}
          {active === 'Style' && <StyleTab />}
          {active === 'Text' && <TextTab />}
          {active === 'Coordinates' && <CoordinatesTab />}
          {active === 'Visibility' && <VisibilityTab />}
        </div>
      </ConsoleDialog>
      {naming && (
        <TemplateNameDialog
          names={templates.map((template) => template.name)}
          onClose={() => setNaming(null)}
          onSave={(templateName) =>
            host.drawingToolsAction({
              type: 'saveTemplate',
              kind: drawing.kind,
              template: {
                name: templateName,
                style: naming.style,
                ...(naming.text !== undefined ? { text: naming.text } : {}),
              },
            })
          }
        />
      )}
    </SettingsContext.Provider>
  )
}
