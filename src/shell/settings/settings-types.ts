// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import type { LucideIcon } from 'lucide-react'
import type { ComponentType } from 'react'
import type { ConsoleController } from '../../workspace/store'

/** 设置项的标题与说明是 Lingui 描述符（msg`…`），渲染处用 i18n._ 翻（设置页表是模块级的，不能用 t）。 */
export type SettingItem = {
  id: string
  title: MessageDescriptor
  description: MessageDescriptor
}

/** 设置页拿到的属性：show(设置项 id) 为假的项不画（搜索时只留命中的）。 */
export type SettingsPageProps = {
  controller: ConsoleController
  show: (itemId: string) => boolean
  /** 打开页时要定位到的条目（翻译页：检查模式右键「编辑翻译…」带来的文案 id）。 */
  entry?: string
}

export type SettingsPage = {
  id: string
  title: MessageDescriptor
  /** 左栏里的分组名；同一组的页在表里挨着排，左栏在组的第一页上方写一次组名。 */
  group: MessageDescriptor
  /** 左栏里标题前的图标（lucide，ISC）。 */
  icon: LucideIcon
  /** 这一页的设置项：搜索按标题与说明过滤；页面组件用同样的 id 决定画不画。 */
  items: readonly SettingItem[]
  Page: ComponentType<SettingsPageProps>
  /** 内容多的页要更宽的设置窗（翻译页的条目表）。 */
  wide?: boolean
}
