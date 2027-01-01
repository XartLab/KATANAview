// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { panelRefLabel, splitPanelRefs } from './panel-ref-text'

it('句首、句中相邻和句尾的引用可逆，保留原有换行和无效字面量', () => {
  const a = '@{"workspaceId":"w","widgetId":"p1","kind":"chart","symbol":"A}B"}'
  const b = '@{"workspaceId":"w","widgetId":"p2","kind":"logs"}'
  const input = a + ' 对照\n@{坏' + b + a + '与' + b
  const parts = splitPanelRefs(input)
  expect(parts.flatMap((part) => (part.kind === 'ref' ? [part.ref.widgetId] : []))).toEqual(['p1', 'p2', 'p1', 'p2'])
  expect(parts.map((part) => (part.kind === 'text' ? part.text : part.raw)).join('')).toBe(input)
})

it('相邻的快照各占一个链接；日志里的换行、引号和另一段引用不会切开它', () => {
  const chart = String.raw`@{"workspaceId":"w","widgetId":"p1","kind":"chart","snapshot":"[Chart] BTCUSDT.P 1h · 2026-10-20 20:00–21:00 (UTC+8)\nO 1021 H 1082 L 1020 C 1081\nkref:bar/a/b/H1/1792497600000"}`
  const log = String.raw`@{"workspaceId":"w","widgetId":"p2","kind":"logs","snapshot":"[日志 #42] INFO\n@{\"workspaceId\":\"w\",\"widgetId\":\"p3\",\"kind\":\"logs\"}"}`
  const parts = splitPanelRefs(`比较${chart}${log}的时间`)
  expect(parts.map((part) => (part.kind === 'text' ? part.text : panelRefLabel(part.ref)))).toEqual([
    '比较',
    'BTCUSDT.P 1h · 10-20 20:00',
    '日志 #42',
    '的时间',
  ])
  expect(parts[1]).toMatchObject({
    kind: 'ref',
    raw: chart,
    ref: {
      snapshot:
        '[Chart] BTCUSDT.P 1h · 2026-10-20 20:00–21:00 (UTC+8)\nO 1021 H 1082 L 1020 C 1081\nkref:bar/a/b/H1/1792497600000',
    },
  })
  expect(parts[2]).toMatchObject({
    kind: 'ref',
    raw: log,
    ref: { snapshot: '[日志 #42] INFO\n@{"workspaceId":"w","widgetId":"p3","kind":"logs"}' },
  })
})

it('不能把普通 JSON、字段不全或含额外正文的内容藏到链接里', () => {
  const text = '@{"workspaceId":"w","widgetId":"p","kind":"chart","body":"正文"} @{} @{"widgetId":"p"}'
  expect(splitPanelRefs(text)).toEqual([{ kind: 'text', text }])
})
