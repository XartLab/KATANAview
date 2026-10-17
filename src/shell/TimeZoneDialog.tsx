import { useSelector } from '@tanstack/react-store'
import { Fragment, useMemo, useState } from 'react'
import { symbolTimeZone } from '@katanaview/market'
import { filterZoneRows, zoneRows } from '../time/zone-list'
import { Button } from '../ui/Button'
import { ConsoleDialog } from '../ui/ConsoleDialog'
import { TextInput } from '../ui/TextInput'
import { activeWorkspace } from '../workspace/model'
import type { ConsoleController } from '../workspace/store'

// 「菜单 › 时区」：全局的显示时区（用户 2026-10-17 定，默认本地），所有面板和图表的时间一起按它写。
// 出处（2026-10-17 读自 issue #193 的转述，原页待核对）：ATAS 的 Settings › Time zones（作用于图表和平台里别的窗口，ATAS 帮助页
// help.atas.net 72000602490）；TradingView 的时区选择在图表底部的时钟、列表是 80+ 个 IANA 时区（support 43000476526）。
// 我们是全局一个、放在菜单里，图表可以在设置 › 时间轴 › 时区里单独改。列表是浏览器认的全部 IANA 时区（Intl.supportedValuesOf），可搜索。
// 列表的写法：「(UTC+8) 上海」偏移加城市、按偏移从小到大排，顶上一组「常用」（见 time/zone-list.ts）；选中的用 ✓（跟菜单里的勾一致）。
// 选了立刻生效（跟声音一样），「完成」只是关窗。

export function TimeZoneDialog({
  open,
  onOpenChange,
  controller,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  controller: ConsoleController
}) {
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title="时区"
      width={520}
      height={540}
      className="kc-templates-dialog"
      description="所有面板和图表显示时间用的时区，默认跟电脑一致；图表可以在自己的设置里单独选。"
      footer={
        <Button variant="primary" onClick={() => onOpenChange(false)}>
          完成
        </Button>
      }
    >
      {open && <ZoneList controller={controller} />}
    </ConsoleDialog>
  )
}

export function ZoneList({ controller }: { controller: ConsoleController }) {
  const zone = useSelector(controller.store, (state) => state.prefs.displayZone)
  const [query, setQuery] = useState('')
  // 偏移按打开这一刻算（夏令时）；中文名要问 Intl 四百多次，只在窗开着时算一遍。
  const [openedAt] = useState(() => Date.now())
  // 「常用」里要放当前图表品种的交易所时区：取聚焦格子里正在看的图表。
  const exchange = useSelector(controller.store, (state) => {
    const workspace = activeWorkspace(state.workspace)
    const pane = workspace.layout.panes.find((item) => item.id === workspace.layout.focusedPaneId)
    const widget = pane?.widgets[pane.activeWidgetIndex]
    return widget?.kind === 'chart' && widget.symbol ? symbolTimeZone(widget.symbol) : null
  })
  const rows = useMemo(() => zoneRows(openedAt, exchange), [openedAt, exchange])
  const shown = filterZoneRows(rows, query)
  return (
    <div className="kc-tm">
      <TextInput
        aria-label="搜索时区"
        placeholder="搜索：纽约、new york、北美东部、UTC+8"
        value={query}
        autoFocus
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="k-label kc-tm-head">
        时区
        <span>
          {shown.length} / {rows.length}
        </span>
      </div>
      <div className="kc-tm-list" role="listbox" aria-label="时区">
        {shown.length === 0 && <p className="kc-tm-empty">没有对得上的时区。</p>}
        {shown.map((row, index) => {
          const current = row.zone === zone
          const heading = row.group !== shown[index - 1]?.group
          return (
            <Fragment key={row.zone}>
              {heading && <div className="k-label kc-tm-group">{row.group === 'common' ? '常用' : '按偏移排'}</div>}
              <div className={`kc-tm-row${current ? ' is-current' : ''}`}>
                <button
                  type="button"
                  role="option"
                  aria-selected={current}
                  className="kc-tm-main"
                  onClick={() => controller.setDisplayZone(row.zone)}
                >
                  <span className="k-pop-check kc-tm-check" aria-hidden>
                    {current ? '✓' : ''}
                  </span>
                  <b>{row.name}</b>
                  <small>{row.detail}</small>
                </button>
              </div>
            </Fragment>
          )
        })}
      </div>
    </div>
  )
}
