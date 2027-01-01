// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSyncExternalStore, type ReactNode } from 'react'
import { LoadingState } from '../../ui/LoadingState'
import type { FetchRegistry } from '../fetching'
import type { TableColumn } from '../table-rows'
import { DataTable } from '../adapters/DataTable'

const none = () => () => {}
const noEntries: ReturnType<FetchRegistry['list']> = []

/**
 * 表格等数据的那一段（#1234）：caption 写「加载 <数据集名> · <来源>」，名字与来源从 query 登记的「在取什么」里读（取到了就撤，所以只在等的时候有）；
 * 写了列的先画真表头。一个 surface 里同时有几个 query 在取时读最先登记的那一个。
 */
export function TableLoading({
  pending,
  columns,
  fetching,
  onRetry,
  fill = false,
  children,
}: {
  pending: boolean
  columns?: readonly TableColumn[]
  fetching?: FetchRegistry
  onRetry?: () => void
  /** 内容撑满一格（#2689：表自己滚、只画看得见的行的件）：载入完的那层也是有高度的 flex 列。 */
  fill?: boolean
  children: ReactNode
}) {
  const { t } = useLingui()
  const entries = useSyncExternalStore(fetching ? fetching.subscribe : none, () => fetching?.list() ?? noEntries)
  const current = entries[0]
  return (
    <>
      {/* 表还在等：样式据此把它下面的注脚先藏着，跟表一起出现，不然表一到就把注脚顶走（analysis.css）。 */}
      {pending && <span hidden className="kc-an-pending" />}
      <LoadingState
        pending={pending}
        label={t`正在载入表格`}
        what={current?.name}
        source={current?.source}
        header={columns && <DataTable columns={columns} sections={[]} headOnly />}
        onRetry={onRetry}
        fill={fill}
      >
        {children}
      </LoadingState>
    </>
  )
}
