'use client'

import { useRef, useState } from 'react'
import { useForm } from '@tanstack/react-form'
import { useHotkey } from '@tanstack/react-hotkeys'
import { useDebouncedValue } from '@tanstack/react-pacer'
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { LabErrorBoundary, ProductCard } from './product-card'
import styles from './tanstack-lab.module.css'

interface OrderRow {
  symbol: string
  side: 'BUY' | 'SELL'
  notional: number
}

const sortingFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
})
const orderColumnHelper = createColumnHelper<typeof sortingFeatures, OrderRow>()
const orderColumns = orderColumnHelper.columns([
  orderColumnHelper.accessor('symbol', { header: '标的' }),
  orderColumnHelper.accessor('side', { header: '方向' }),
  orderColumnHelper.accessor('notional', {
    header: '名义金额',
    cell: ({ getValue }) => getValue().toLocaleString('zh-CN'),
  }),
])
const orderRows: OrderRow[] = [
  { symbol: '600519.SS', side: 'BUY', notional: 860_000 },
  { symbol: '300750.SZ', side: 'SELL', notional: 420_000 },
  { symbol: '000001.SZ', side: 'BUY', notional: 610_000 },
]

function TableCard() {
  const table = useTable({ features: sortingFeatures, columns: orderColumns, data: orderRows })
  const sorting = table.state.sorting

  return (
    <ProductCard
      name="Table"
      maturity="fresh v9"
      status="ready"
      evidence={`headless row model 已生成 ${table.getRowModel().rows.length} 行；排序状态 ${sorting.length ? `${sorting[0]?.id}:${sorting[0]?.desc ? 'desc' : 'asc'}` : 'none'}。`}
    >
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header) => (
                  <th key={header.id}>
                    {header.isPlaceholder ? null : (
                      <button type="button" onClick={header.column.getToggleSortingHandler()}>
                        <table.FlexRender header={header} />
                        {header.column.getIsSorted() === 'asc' ? ' ↑' : header.column.getIsSorted() === 'desc' ? ' ↓' : ''}
                      </button>
                    )}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr key={row.id} data-testid="table-row">
                {row.getAllCells().map((cell) => (
                  <td key={cell.id}><table.FlexRender cell={cell} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ProductCard>
  )
}

function FormCard() {
  const [submitted, setSubmitted] = useState<string | null>(null)
  const form = useForm({
    defaultValues: { notional: '' },
    onSubmit: ({ value }) => setSubmitted(value.notional),
  })

  return (
    <ProductCard
      name="Form"
      maturity="stable v1"
      status={submitted ? 'ready' : 'pending'}
      evidence={submitted ? `表单通过校验并提交名义金额 ${submitted}。` : '字段状态与校验器已运行；等待有效提交。'}
    >
      <form
        className={styles.stack}
        onSubmit={(event) => {
          event.preventDefault()
          event.stopPropagation()
          void form.handleSubmit()
        }}
      >
        <form.Field
          name="notional"
          validators={{
            onSubmit: ({ value }) => {
              const amount = Number(value)
              return Number.isFinite(amount) && amount > 0 ? undefined : '请输入有效且大于 0 的名义金额'
            },
          }}
        >
          {(field) => (
            <>
              <label className={styles.muted} htmlFor={field.name}>名义金额</label>
              <input
                id={field.name}
                name={field.name}
                className={`${styles.input} ${field.state.meta.errors.length ? styles.inputError : ''}`}
                inputMode="decimal"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
              />
              {field.state.meta.errors.map((error) => (
                <p className={styles.errorText} role="alert" key={String(error)}>{String(error)}</p>
              ))}
            </>
          )}
        </form.Field>
        <button className={styles.button} type="submit">校验并提交</button>
        {submitted ? <output className={styles.value}>已提交 {submitted}</output> : null}
      </form>
    </ProductCard>
  )
}

function HotkeysCard() {
  const [triggerCount, setTriggerCount] = useState(0)
  useHotkey('Shift+L', () => setTriggerCount((count) => count + 1), {
    ignoreInputs: true,
    preventDefault: true,
  })

  return (
    <ProductCard
      name="Hotkeys"
      maturity="alpha"
      status="ready"
      evidence={`Shift+L 已注册；触发 ${triggerCount} 次，文本输入框明确排除。`}
    >
      <div className={styles.stack}>
        <p className={styles.output}>在页面空白处按 <kbd>Shift+L</kbd>，计数：<strong data-testid="hotkey-count" className={styles.value}>{triggerCount}</strong></p>
        <label className={styles.muted} htmlFor="hotkey-guard">输入保护验证</label>
        <input id="hotkey-guard" className={styles.input} placeholder="在这里按 Shift+L 不会触发" />
      </div>
    </ProductCard>
  )
}

function VirtualCard() {
  const viewportRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: 10_000,
    getScrollElement: () => viewportRef.current,
    observeElementRect: (instance, callback) => {
      const element = instance.scrollElement
      if (!element) return
      const report = () => callback({
        width: Math.round(element.getBoundingClientRect().width || 640),
        height: 224,
      })
      report()
      if (typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(report)
      observer.observe(element)
      return () => observer.disconnect()
    },
    estimateSize: () => 28,
    overscan: 5,
    initialRect: { width: 640, height: 224 },
  })
  const items = virtualizer.getVirtualItems()

  return (
    <ProductCard
      name="Virtual"
      maturity="stable"
      status={items.length > 0 && items.length < 100 ? 'ready' : 'pending'}
      evidence={`10,000 行数据中仅挂载可视窗口 ${items.length} 行。`}
    >
      <p className={styles.muted}>已挂载 <strong data-testid="virtual-count" className={styles.value}>{items.length}</strong> / 10,000</p>
      <div ref={viewportRef} className={styles.virtualViewport} data-testid="virtual-viewport">
        <div className={styles.virtualInner} style={{ height: virtualizer.getTotalSize() }}>
          {items.map((item) => (
            <div
              className={styles.virtualRow}
              data-testid="virtual-row"
              key={item.key}
              style={{ transform: `translateY(${item.start}px)` }}
            >
              row-{String(item.index + 1).padStart(5, '0')} · deterministic compatibility record
            </div>
          ))}
        </div>
      </div>
    </ProductCard>
  )
}

function PacerCard() {
  const [rawValue, setRawValue] = useState('600519')
  const [debouncedValue] = useDebouncedValue(rawValue, { wait: 300 })
  const isPending = rawValue !== debouncedValue

  return (
    <ProductCard
      name="Pacer"
      maturity="beta / pre-1.0"
      status={isPending ? 'pending' : 'ready'}
      evidence={isPending ? '输入更新已进入 300ms debounce 窗口。' : `debounce 已提交“${debouncedValue}”；未创建行情轮询。`}
    >
      <div className={styles.stack}>
        <label className={styles.muted} htmlFor="pacer-input">本地筛选输入</label>
        <input id="pacer-input" className={styles.input} value={rawValue} onChange={(event) => setRawValue(event.target.value)} />
        <output data-testid="pacer-output" className={styles.value}>{debouncedValue}</output>
      </div>
    </ProductCard>
  )
}

export function HeadlessUiLab() {
  return (
    <div className={styles.grid}>
      <LabErrorBoundary label="Table"><TableCard /></LabErrorBoundary>
      <LabErrorBoundary label="Form"><FormCard /></LabErrorBoundary>
      <LabErrorBoundary label="Hotkeys"><HotkeysCard /></LabErrorBoundary>
      <LabErrorBoundary label="Virtual"><VirtualCard /></LabErrorBoundary>
      <LabErrorBoundary label="Pacer"><PacerCard /></LabErrorBoundary>
    </div>
  )
}
