// SPDX-License-Identifier: AGPL-3.0-only
// 差异视图（#1070，父规格 #1067 第三节）：工具定义（JSON）或脚本改动前后的统一视图行差异，#1012 的对比视图和 #939 的「Agent 改的脚本」用。
// 结构与密度参照 Kobra 的 file-diff（kobra.systems/components/file-diff，2026-10-26 实测：头部名字加「+3 −1」、两列行号、
// 装订线 −/+、删除行淡红底加左侧条纹、新增行淡绿底加左侧实心条、mono 13px、只有统一视图）；只照实测的量，没有取它的代码或样式。
// 皮肤用我们的 token：删除行左边是点阵条（4 实 2 空，同 DotMatrix），不用斜纹——斜纹是 L4 告警的警示条纹，不能混。
// 行级差异用 jsdiff（BSD-3-Clause），见 definition-diff-model.ts。不做语法高亮（v1）。
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { ChevronsUpDown } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  definitionText,
  diffCounts,
  diffRows,
  foldItems,
  type DefinitionSource,
  type DiffRow,
} from './definition-diff-model'

const SIGN: Record<DiffRow['kind'], string> = { ctx: '', add: '+', del: '−' }

/** language 现在只标在根节点上（data-language），给以后的语法高亮留位；对象来源都按 JSON 转成文本。 */
export function DefinitionDiff({
  name,
  before,
  after,
  language = 'json',
}: {
  name: string
  before: DefinitionSource
  after: DefinitionSource
  language?: 'json' | 'katana-script'
}) {
  const { t } = useLingui()
  const beforeText = definitionText(before)
  const afterText = definitionText(after)
  const rows = useMemo(() => diffRows(beforeText, afterText), [beforeText, afterText])
  const { added, removed } = diffCounts(rows)
  // 展开过的折叠段按行号记；差异变了，旧的行号不再指同一段，渲染时重置（React 文档：由 props 推导的状态在渲染时调整）。
  const [open, setOpen] = useState<{ rows: readonly DiffRow[]; folds: ReadonlySet<number> }>({
    rows,
    folds: new Set(),
  })
  if (open.rows !== rows) setOpen({ rows, folds: new Set() })
  const expandLabel = (count: number) => t`展开 ${count} 行`
  const items = foldItems(rows, open.rows === rows ? open.folds : new Set())
  return (
    <figure className="k-ddiff" data-language={language}>
      <figcaption className="k-ddiff-head">
        <span className="k-ddiff-name">{name}</span>
        <span className="k-ddiff-count" role="img" aria-label={t`新增 ${added} 行，删除 ${removed} 行`}>
          <span className="k-ddiff-added">+{added}</span>
          <span className="k-ddiff-removed">
            {'−'}
            {removed}
          </span>
        </span>
      </figcaption>
      <div className="k-ddiff-scroll">
        <table className="k-ddiff-table">
          <tbody>
            {items.map((item) =>
              item.type === 'fold' ? (
                <tr key={`fold-${item.from}`} className="k-ddiff-fold">
                  <td colSpan={5}>
                    <Button
                      variant="ghost"
                      className="k-ddiff-expand"
                      onClick={() => setOpen({ rows, folds: new Set(open.folds).add(item.from) })}
                    >
                      <span className="k-ddiff-expand-label">
                        <ChevronsUpDown size={12} aria-hidden="true" />
                        {expandLabel(item.count)}
                      </span>
                    </Button>
                  </td>
                </tr>
              ) : (
                <tr key={item.index} className={`k-ddiff-row ${item.row.kind}`}>
                  <td className="k-ddiff-bar" />
                  <td className="k-ddiff-no">{item.row.oldNo}</td>
                  <td className="k-ddiff-no">{item.row.newNo}</td>
                  <td className="k-ddiff-sign">{SIGN[item.row.kind]}</td>
                  <td className="k-ddiff-code">{item.row.text}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
    </figure>
  )
}
