// SPDX-License-Identifier: AGPL-3.0-only
import type { ComponentType } from 'react'
import type { ConsoleController } from '../workspace/store'

export type SettingItem = {
  id: string
  title: string
  description: string
}

/** 设置页拿到的属性：show(设置项 id) 为假的项不画（搜索时只留命中的）。 */
export type SettingsPageProps = {
  controller: ConsoleController
  show: (itemId: string) => boolean
}

export type SettingsPage = {
  id: string
  title: string
  /** 这一页的设置项：搜索按标题与说明过滤；页面组件用同样的 id 决定画不画。 */
  items: readonly SettingItem[]
  Page: ComponentType<SettingsPageProps>
}
