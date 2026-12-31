import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec } from '@katanaview/ledger'
import type { PaperRouteQuote } from '@katanaview/market/wire/trading'
import { Button } from '../../ui/Button'
import { ListTable } from '../kit/table/ListTable'
import { routeDepth } from './route-depth'

const display = (value: string) => dec(value).precision(10).toFixed()

export function RouteDepth({
  quote,
  label,
  account,
  onQuantity,
}: {
  quote: PaperRouteQuote
  label: (id: string) => string
  account: string | null | undefined
  onQuantity: (amount: string) => void
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const paths = quote.conversion?.paths
  const rows = open ? routeDepth(quote, account) : []
  return (
    <>
      {quote.solver && (
        <p role="status">
          {quote.solver === 'bounded'
            ? t`步长组合超出求解范围，显示可行分配，未保证最优`
            : t`已按各场所数量步长和整单费用求解`}
        </p>
      )}
      {paths?.length && quote.conversion ? (
        <ListTable
          label={t`同量换出路径`}
          rows={paths}
          rowId={(_, i) => String(i)}
          columns={[
            { id: 'venue', label: t`路径`, width: 148, cell: (r) => (r.account ? label(r.account) : t`跨场所`) },
            { id: 'cash', label: t`首段净收` + ' ' + quote.quote, width: 128, cell: (r) => display(r.proceeds) },
            {
              id: 'target',
              label: t`最终换入` + ' ' + quote.conversion.base,
              width: 128,
              cell: (r) => (r.qty == null ? t`第二段不可成交` : display(r.qty)),
            },
            {
              id: 'remainder',
              label: t`结余` + ' ' + quote.quote,
              width: 105,
              cell: (r) => (r.remainder == null ? '—' : display(r.remainder)),
            },
            { id: 'chosen', label: t`分配`, width: 88, cell: (r) => (r.selected ? t`已选` : '—') },
          ]}
        />
      ) : null}
      {quote.venues.some((v) => v.alone?.depth?.length) && (
        <div className="kc-book-tools">
          <Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{t`合并可用深度`}</Button>
          {open && t`各场所独立计算至本次询价量，按首段含费价排序。点累计量仅填入新询价。`}
        </div>
      )}
      {open && (
        <ListTable
          label={t`含费可用深度`}
          rows={rows}
          rowId={(_, i) => String(i)}
          columns={[
            { id: 'venue', label: t`场所`, width: 136, cell: (r) => label(r.account) },
            { id: 'price', label: t`价格`, width: 104, cell: (r) => r.price },
            { id: 'net', label: t`含费单价`, width: 114, cell: (r) => display(r.net) },
            { id: 'size', label: t`本档可成`, width: 88, cell: (r) => r.qty },
            {
              id: 'depth',
              label: t`累计量`,
              width: 96,
              cell: (r) => (
                <Button size="sm" onClick={() => onQuantity(r.quantity)}>
                  {r.quantity}
                </Button>
              ),
            },
            { id: 'vwap', label: t`累计含费均价`, width: 124, cell: (r) => display(r.average) },
          ]}
        />
      )}
    </>
  )
}
