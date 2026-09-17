import type { Layout } from 'react-grid-layout/legacy'
import type { Workspace } from '@/lib/workspace-model'

export const SAVED_VIEWS_STORAGE_KEY = 'katana-saved-views-v1'

export type SavedViewSnapshot = Pick<
  Workspace,
  | 'panels'
  | 'containers'
  | 'layout'
  | 'theme'
  | 'filters'
  | 'universe'
  | 'groupQuotes'
  | 'caseId'
  | 'templateId'
  | 'templateFamily'
>

export type SavedView = {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  snapshot: SavedViewSnapshot
}

function clone<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value)
  return JSON.parse(JSON.stringify(value)) as T
}

export function snapshotWorkspace(workspace: Workspace): SavedViewSnapshot {
  return clone({
    panels: workspace.panels,
    containers: workspace.containers,
    layout: workspace.layout as Layout,
    theme: workspace.theme,
    filters: workspace.filters,
    universe: workspace.universe,
    groupQuotes: workspace.groupQuotes,
    caseId: workspace.caseId,
    templateId: workspace.templateId,
    templateFamily: workspace.templateFamily,
  })
}

export function createSavedView(workspace: Workspace, name: string, now = new Date()): SavedView {
  const normalized = name.trim() || `${workspace.name} 视图`
  const timestamp = now.toISOString()
  return {
    id: `view-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
    name: normalized,
    createdAt: timestamp,
    updatedAt: timestamp,
    snapshot: snapshotWorkspace(workspace),
  }
}

// 泛型只为保住调用方的 PanelType 收窄：快照本身按 lib 级 Workspace<string> 存，
// 恢复时把 panels/containers/layout 原样接回同一形状的工作区。
export function restoreSavedView<W extends Workspace>(workspace: W, view: SavedView): W {
  const snapshot = clone(view.snapshot)
  return {
    ...workspace,
    ...snapshot,
    panels: snapshot.panels.map((panel) => ({ ...panel, config: clone(panel.config) })),
    containers: snapshot.containers.map((container) => ({ ...container, memberIds: [...container.memberIds] })),
    layout: snapshot.layout.map((item) => ({ ...item })),
    filters: clone(snapshot.filters),
    groupQuotes: clone(snapshot.groupQuotes),
  } as W
}

export function parseSavedViews(raw: string | null): SavedView[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isSavedView).map((view) => clone(view))
  } catch {
    return []
  }
}

export function isSavedView(value: unknown): value is SavedView {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<SavedView>
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.name === 'string' &&
    typeof candidate.createdAt === 'string' &&
    typeof candidate.updatedAt === 'string' &&
    !!candidate.snapshot &&
    typeof candidate.snapshot === 'object' &&
    Array.isArray(candidate.snapshot.panels) &&
    Array.isArray(candidate.snapshot.containers) &&
    Array.isArray(candidate.snapshot.layout)
  )
}

export function upsertSavedView(views: SavedView[], next: SavedView): SavedView[] {
  const index = views.findIndex((view) => view.id === next.id)
  if (index < 0) return [...views, clone(next)]
  const updated = [...views]
  updated[index] = clone(next)
  return updated
}

export function removeSavedView(views: SavedView[], id: string): SavedView[] {
  return views.filter((view) => view.id !== id)
}
