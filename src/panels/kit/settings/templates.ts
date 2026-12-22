// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { compactSettings, emptyConfig, isLayer, resolveColumns, sameSnapshot, snapshot } from '../config'
import type { PanelAction, PanelConfig, PanelSpec, TemplateBook, TemplateSnapshot } from '../types'

// 模板九动作照 ATAS Templates：Load · Reset · Defaults · Add · Save · Delete · Rename · Export · Import。
// 每种面板一本模板簿；新建面板时自动套用该簿的默认模板。

export const emptyBook = (): TemplateBook => ({ items: {}, defaultName: null })

type TemplateAction = Extract<PanelAction, { type: 'template' }>
export type TemplateOutcome = { book: TemplateBook; config: PanelConfig; message: string }

const validName = (name: string | undefined): name is string =>
  typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 64

export function templateDirty(spec: PanelSpec, book: TemplateBook, config: PanelConfig): boolean {
  const item = config.template ? book.items[config.template] : undefined
  return !!item && !sameSnapshot(spec, item, config)
}

export function configForNewPanel(spec: PanelSpec, book: TemplateBook | undefined): PanelConfig {
  const name = book?.defaultName
  const item = name ? book.items[name] : undefined
  return item ? { ...structuredClone(item), template: name! } : emptyConfig()
}

export function applyTemplateAction(
  spec: PanelSpec,
  book: TemplateBook,
  config: PanelConfig,
  action: TemplateAction,
): TemplateOutcome | string {
  const name = action.name?.trim()
  switch (action.op) {
    case 'preset': {
      const preset = spec.presets?.find((item) => item.name === name)
      if (!preset) return t`没有模板 ${name ?? ''}`.trim()
      const columns = resolveColumns(spec.columns, config.columns)
      const ids = preset.columns
      // 局部列预设只重排它声明的那组，保留同一面板其它视图里的宽度、位置和可见性。
      const scope =
        'columnScope' in preset && Array.isArray(preset.columnScope) ? new Set<string>(preset.columnScope) : null
      const ordered = ids
        ? resolveColumns(spec.columns, [
            ...ids.flatMap((id) =>
              columns.filter((column) => column.id === id).map((column) => ({ ...column, visible: true })),
            ),
            ...columns.filter((column) => !ids.includes(column.id)).map((column) => ({ ...column, visible: false })),
          ])
        : config.columns
      return {
        book,
        config: {
          ...config,
          settings: compactSettings(spec, { ...config.settings, ...preset.settings }),
          columns: scope
            ? [...columns.filter((c) => !scope.has(c.id)), ...ordered.filter((c) => scope.has(c.id))]
            : ordered,
          template: null,
        },
        message: t`已应用模板 ${name ?? ''}`,
      }
    }
    case 'load': {
      const item = name ? book.items[name] : undefined
      if (!item) return t`没有模板 ${name ?? ''}`.trim()
      return { book, config: { ...structuredClone(item), template: name! }, message: t`已应用模板 ${name ?? ''}` }
    }
    case 'save': {
      const target = name || config.template
      if (!target || !book.items[target]) return t`先选中或新建一个模板`
      return {
        book: { ...book, items: { ...book.items, [target]: snapshot(spec, config) } },
        config: { ...config, template: target },
        message: t`已保存 ${target}`,
      }
    }
    case 'add': {
      if (!validName(name)) return t`输入模板名（1–64 字）`
      if (book.items[name]) return t`已存在同名模板`
      return {
        book: { ...book, items: { ...book.items, [name]: snapshot(spec, config) } },
        config: { ...config, template: name },
        message: t`已新建 ${name}`,
      }
    }
    case 'delete': {
      if (!name || !book.items[name]) return t`先选中一个模板`
      const items = { ...book.items }
      delete items[name]
      return {
        book: { items, defaultName: book.defaultName === name ? null : book.defaultName },
        config: config.template === name ? { ...config, template: null } : config,
        message: t`已删除 ${name}`,
      }
    }
    case 'rename': {
      const next = action.newName?.trim()
      if (!name || !book.items[name]) return t`先选中一个模板`
      if (!validName(next)) return t`输入新名字（1–64 字）`
      if (next !== name && book.items[next]) return t`已存在同名模板`
      const items: Record<string, TemplateSnapshot> = {}
      for (const [key, value] of Object.entries(book.items)) items[key === name ? next : key] = value
      return {
        book: { items, defaultName: book.defaultName === name ? next : book.defaultName },
        config: config.template === name ? { ...config, template: next } : config,
        message: t`已改名为 ${next}`,
      }
    }
    case 'default': {
      if (name && !book.items[name]) return t`没有模板 ${name}`
      return {
        book: { ...book, defaultName: name || null },
        config,
        message: name ? t`新建面板将默认套用 ${name}` : t`已取消默认模板`,
      }
    }
    case 'link': {
      if (!name || !book.items[name]) return t`没有模板 ${name ?? ''}`.trim()
      return { book, config: { ...config, template: name }, message: t`已关联模板 ${name}` }
    }
    case 'reset':
      return { book, config: emptyConfig(), message: t`已恢复出厂设置` }
    case 'import': {
      const parsed = parseTemplateFile(spec, action.json ?? '')
      if (typeof parsed === 'string') return parsed
      let target = parsed.name
      while (book.items[target]) target += ' (2)'
      return {
        book: { ...book, items: { ...book.items, [target]: parsed.snapshot } },
        config,
        message: t`已导入 ${target}`,
      }
    }
  }
}

export function exportTemplate(spec: PanelSpec, book: TemplateBook, name: string): string | null {
  const item = book.items[name]
  return item ? JSON.stringify({ kind: spec.kind, name, ...item }, null, 2) : null
}

function parseTemplateFile(spec: PanelSpec, json: string): { name: string; snapshot: TemplateSnapshot } | string {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return t`文件格式不兼容：不是 JSON`
  }
  if (!value || typeof value !== 'object') return t`文件格式不兼容`
  const file = value as Record<string, unknown>
  if (file.kind !== spec.kind) return t`文件格式不兼容：这不是 ${spec.kind} 的模板`
  const settings = file.settings
  const columns = file.columns
  const toolbar = file.toolbar as Record<string, unknown> | undefined
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return t`文件格式不兼容：缺少 settings`
  if (
    !Array.isArray(columns) ||
    !columns.every(
      (column) =>
        column &&
        typeof column.id === 'string' &&
        typeof column.visible === 'boolean' &&
        typeof column.width === 'number',
    )
  )
    return t`文件格式不兼容：columns 不合法`
  if (
    !toolbar ||
    !Array.isArray(toolbar.hidden) ||
    !Array.isArray(toolbar.order) ||
    ![...toolbar.hidden, ...toolbar.order].every((id) => typeof id === 'string')
  )
    return t`文件格式不兼容：toolbar 不合法`
  const layers = file.layers ?? []
  if (!Array.isArray(layers) || !layers.every(isLayer)) return t`文件格式不兼容：layers 不合法`
  const name =
    typeof file.name === 'string' && validName(file.name)
      ? file.name.trim()
      : t({ message: '导入的模板', context: 'newdata' })
  return {
    name,
    snapshot: {
      settings: compactSettings(spec, settings as Record<string, never>),
      columns: resolveColumns(spec.columns, columns),
      toolbar: { hidden: toolbar.hidden as string[], order: toolbar.order as string[] },
      layers: layers as TemplateSnapshot['layers'],
    },
  }
}
