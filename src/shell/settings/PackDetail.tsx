// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { useSelector } from '@tanstack/react-store'
import type { PackEntry, PacksView } from '../../connections/service/packs'
import { packTools } from '../../analysis/pack-tools'
import { packBoards } from '../../workspace/templates/pack-boards'
import type { ConsoleController } from '../../workspace/store'
import { Button } from '../../ui/Button'
import { renderProblem } from '../../i18n/problem'
import { formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { CATEGORY_NAMES, itemLabel, itemsOfPack, joinList } from './packs-model'

/** 一个扩展的详情（#2058）：版本与来源、权限、每一类登记了什么（工具与看板模板过不了校验的带原因）、配色可以选用、非内置的可以卸载。 */
export function PackDetail({
  view,
  pack,
  controller,
  onBack,
  onRemove,
  onReconfirm,
}: {
  view: PacksView
  pack: PackEntry
  controller: ConsoleController
  onBack: () => void
  onRemove: (pack: PackEntry) => void
  onReconfirm: (pack: PackEntry) => void
}) {
  const { t, i18n } = useLingui()
  useDisplayZone()
  // 卸载要再点一次确认：卸了用到它的格子都会变成「扩展已卸载」。
  const [confirmingRemove, setConfirmingRemove] = useState(false)
  const palette = useSelector(controller.store, (state) => state.prefs.appearance.palette)
  const tools = packTools().filter((tool) => tool.source.pack === pack.id)
  const boards = packBoards().filter((board) => board.pack === pack.id)
  const problem = (category: string, id: string): string => {
    if (category === 'tools') {
      const tool = tools.find((item) => item.id === id)
      return tool && tool.definition === null ? joinList(tool.problems.map((p) => renderProblem(p, i18n))) : ''
    }
    if (category === 'boards')
      return joinList((boards.find((item) => item.id === id)?.problems ?? []).map((p) => renderProblem(p, i18n)))
    return ''
  }
  return (
    <div className="kc-packs-detail">
      <Button onClick={onBack}>{t`← 返回列表`}</Button>
      <h2>
        {pack.id} <small>{pack.version ?? ''}</small>
      </h2>
      <p className="kc-packs-note">{pack.builtin ? t`随应用发的内置扩展，卸不掉。` : t`装进数据目录的扩展。`}</p>
      {pack.state === 'disabled' && (
        <p className="kc-packs-note" role="status">
          {pack.disabledAt === null
            ? t`已停用，它登记的内容不在目录里。`
            : t`${formatMonthDayMinute(pack.disabledAt)} 停用，它登记的内容不在目录里。`}
        </p>
      )}
      {pack.error && (
        <p className="kc-packs-error" role="alert">
          {pack.needsConfirmation ? pack.error : t`装载失败，已自动停用：${pack.error}`}
        </p>
      )}
      {pack.needsConfirmation && pack.name !== null && (
        <div role="alert" className="kc-packs-error">
          <p>
            {t`权限变了，待确认：这个扩展现在要的权限比你确认过的多，没有装载。新的网络域名：`}
            {pack.needsConfirmation.network.length ? joinList(pack.needsConfirmation.network) : t`无`}
            {t`；运行器命令：`}
            {pack.needsConfirmation.runner.length ? joinList(pack.needsConfirmation.runner) : t`无`}
          </p>
          <Button onClick={() => onReconfirm(pack)}>{t`查看并确认…`}</Button>
        </div>
      )}
      {/* 停用的包没装载：权限与登记项读不到，不写「无」冒充（启用后再看）。 */}
      {pack.state !== 'disabled' && (
        <>
          <h3>{t`权限`}</h3>
          <ul aria-label={t`权限`}>
            <li>
              {t`网络域名：`}
              {pack.permissions.network.length ? joinList(pack.permissions.network) : t`无`}
            </li>
            <li>
              {t`运行器命令：`}
              {pack.permissions.runner.length ? joinList(pack.permissions.runner) : t`无`}
            </li>
            <li>{t`下单、账户、密钥：永远没有`}</li>
          </ul>
          {pack.markets.length > 0 && (
            <p className="kc-packs-note">
              {t`市场：`}
              {joinList(pack.markets)}
            </p>
          )}
          {((pack.contributes.widgets ?? 0) > 0 ||
            (view.items.widgets ?? []).some((item) => item.pack === pack.id)) && (
            <p className="kc-packs-note" role="note">
              {t`这个扩展带代码部件：它能读到的数据，浏览器无法完全阻止它传出去，装之前要信得过作者。`}
            </p>
          )}
          <h3>{t`登记了什么`}</h3>
          {itemsOfPack(view, pack.id).map(({ category, items }) => (
            <section key={category} aria-label={CATEGORY_NAMES[category] ? i18n._(CATEGORY_NAMES[category]) : category}>
              <h4>
                {CATEGORY_NAMES[category] ? i18n._(CATEGORY_NAMES[category]) : category} · {items.length}
              </h4>
              <ul>
                {items.map((item) => {
                  const bad = problem(category, item.id)
                  const key = `${pack.id}/${item.id}`
                  return (
                    <li key={item.id}>
                      {itemLabel(category, item)}
                      {bad && (
                        <span className="kc-packs-error">
                          {' '}
                          — {t`没有进目录：`}
                          {bad}
                        </span>
                      )}
                      {category === 'palettes' && (
                        <Button onClick={() => controller.setAppearance({ palette: palette === key ? null : key })}>
                          {palette === key ? t`停用` : t`使用`}
                        </Button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </>
      )}
      {!pack.builtin && pack.name !== null && (
        <div className="kc-packs-actions">
          {confirmingRemove ? (
            <>
              <span className="kc-packs-note">{t`卸载后用到它的格子会显示「扩展已卸载」。确定卸载？`}</span>
              <Button variant="danger" onClick={() => onRemove(pack)}>
                {t`确定卸载`}
              </Button>
              <Button onClick={() => setConfirmingRemove(false)}>{t`取消`}</Button>
            </>
          ) : (
            <Button variant="danger" onClick={() => setConfirmingRemove(true)}>
              {t`卸载`}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
