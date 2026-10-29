// SPDX-License-Identifier: AGPL-3.0-only
import type { TableColumn } from '../table-rows'

/** 表头：数的列靠右（照自选面板）。 */
export function TableHeadView({ columns }: { columns: readonly TableColumn[] }) {
  return (
    <thead>
      <tr>
        {columns.map((column) => (
          <th key={column.key} scope="col" className={column.format && column.format !== 'text' ? 'is-num' : undefined}>
            {column.label}
          </th>
        ))}
      </tr>
    </thead>
  )
}
