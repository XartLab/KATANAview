// SPDX-License-Identifier: AGPL-3.0-only
import type { WidgetDefinition, WidgetRegistry } from '@katana/widget-sdk'

// 代码部件的登记表（规格 #2056 第 2、5 条）：装载一个扩展的 contributes.widgets 时登记，返回撤销函数；扩展卸载或重新装载时撤掉。
// 现在由 widget-source.ts 在第一次用到某个扩展时装载；M1（#2057）的装载层接上后，由它按同一个 widgetsCategory.load 登记。

const key = (extension: string, widget: string) => `${extension}/${widget}`

export function createWidgetRegistry(): WidgetRegistry & {
  find(extension: string, widget: string): WidgetDefinition | null
} {
  const entries = new Map<string, WidgetDefinition>()
  return {
    add(definition) {
      const id = key(definition.extension, definition.id)
      entries.set(id, definition)
      return () => {
        if (entries.get(id) === definition) entries.delete(id)
      }
    },
    find: (extension, widget) => entries.get(key(extension, widget)) ?? null,
  }
}

export const widgetRegistry = createWidgetRegistry()
