// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'
import { todayField } from '../kit/today-view'
const Tasks = lazyBody(() => import('./TodayTasks'), 'TodayTasks')

const InboxBody = lazyBody(() => import('./InboxBody'), 'InboxBody')

// 收件箱（#1915 第四刀）：KATANA 自己的收件箱，条目存在本机服务里；本机服务的任务、价格告警、连着的 Agent（OpenAlice）是它的来源。
// 没有自己的连接与设置：镜像 OpenAlice 时复用对话面板连着的那个 Agent（决策记录 0038）。

export const inboxSpec: PanelSpec = {
  kind: 'inbox',
  settingsTitle: msg`收件箱`,
  tabs: [],
  fields: [todayField],
  tools: [],
  Body: ({ ctx }) => (ctx.settings.todayView ? <Tasks ctx={ctx} /> : <InboxBody ctx={ctx} />),
  status: () => 'ready',
}
