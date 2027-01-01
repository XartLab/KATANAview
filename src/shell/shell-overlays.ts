// SPDX-License-Identifier: AGPL-3.0-only
// 外壳的浮层：打开时才用得到，不进首屏。空闲时预取一遍，第一次打开照样是即时的。
import { onDemand } from '../panels/kit/on-demand'

export const AlertDialog = onDemand(() => import('./alerts/AlertDialog').then((m) => m.AlertDialog))
export const AppSettingsDialog = onDemand(() => import('./settings/AppSettingsDialog').then((m) => m.AppSettingsDialog))
export const CompareDialog = onDemand(() => import('./workspace/CompareDialog').then((m) => m.CompareDialog))
export const ConnectionsDialog = onDemand(() =>
  import('./connections/ConnectionsDialog').then((m) => m.ConnectionsDialog),
)
export const QuickSearch = onDemand(() => import('./menus/QuickSearch').then((m) => m.QuickSearch))
export const StockPreview = onDemand(() => import('../panels/symbol-details/StockPreview').then((m) => m.StockPreview))
export const SaveTemplateDialog = onDemand(() =>
  import('./workspace/SaveTemplateDialog').then((m) => m.SaveTemplateDialog),
)
export const TemplateLibraryDialog = onDemand(() =>
  import('./workspace/TemplateLibraryDialog').then((m) => m.TemplateLibraryDialog),
)
export const WorkspaceManagerDialog = onDemand(() =>
  import('./workspace/WorkspaceManagerDialog').then((m) => m.WorkspaceManagerDialog),
)
export const FirstTrade = onDemand(() => import('./onboarding/FirstTrade').then((m) => m.FirstTrade))
export const Onboarding = onDemand(() => import('./onboarding/Onboarding').then((m) => m.Onboarding))
export const WorkspaceTour = onDemand(() => import('./workspace/WorkspaceTour').then((m) => m.WorkspaceTour))

const OVERLAYS = [
  AlertDialog,
  AppSettingsDialog,
  CompareDialog,
  ConnectionsDialog,
  FirstTrade,
  Onboarding,
  QuickSearch,
  SaveTemplateDialog,
  StockPreview,
  TemplateLibraryDialog,
  WorkspaceManagerDialog,
  WorkspaceTour,
]

/** 首屏画完、浏览器空下来以后预取全部浮层；返回取消函数。 */
export function preloadOverlaysWhenIdle(): () => void {
  const run = () => {
    for (const overlay of OVERLAYS) void overlay.preload()
  }
  if (typeof requestIdleCallback !== 'function') {
    const timer = setTimeout(run)
    return () => clearTimeout(timer)
  }
  const id = requestIdleCallback(run)
  return () => cancelIdleCallback(id)
}
