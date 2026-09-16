// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DataTable } from './data-table'
import type { ColumnDef } from './data-table'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

type Row = { id: string; symbol: string; price: number; pct: number }

function makeColumns(): ColumnDef<Row>[] {
  return [
    {
      id: 'symbol',
      accessorKey: 'symbol',
      header: 'Symbol',
      cell: info => info.getValue() as string,
    },
    {
      id: 'price',
      accessorKey: 'price',
      header: 'Price',
      meta: { numeric: true },
      cell: info => (info.getValue() as number).toFixed(2),
    },
    {
      id: 'pct',
      accessorKey: 'pct',
      header: 'Change %',
      meta: { numeric: true },
      cell: info => `${(info.getValue() as number).toFixed(2)}%`,
    },
  ]
}

function makeRows(start: number, count: number): Row[] {
  const out: Row[] = []
  for (let i = 0; i < count; i++) {
    out.push({
      id: `r${start + i}`,
      symbol: `S${start + i}`,
      price: 100 + (start + i) * 0.5,
      pct: ((start + i) % 7) - 3,
    })
  }
  return out
}

describe('DataTable — basic rendering', () => {
  it('renders a table with caption, header row, and body rows', () => {
    const rows = makeRows(0, 3)
    act(() =>
      root.render(
        <DataTable<Row> columns={makeColumns()} rows={rows} caption="Screener" />,
      ),
    )
    const table = container.querySelector('table')
    expect(table).not.toBeNull()
    const caption = table?.querySelector('caption')
    expect(caption?.textContent).toBe('Screener')
    const ths = table?.querySelectorAll('th[scope="col"]')
    expect(ths?.length).toBe(3)
    expect(ths?.[0]?.textContent).toBe('Symbol')
    expect(ths?.[1]?.textContent).toBe('Price')
    expect(ths?.[2]?.textContent).toBe('Change %')
    const bodyRows = table?.querySelectorAll('tbody tr')
    expect(bodyRows?.length).toBe(3)
  })
})

describe('DataTable — empty state', () => {
  it('renders emptyLabel when rows is empty', () => {
    act(() =>
      root.render(
        <DataTable<Row> columns={makeColumns()} rows={[]} caption="Screener" />,
      ),
    )
    const table = container.querySelector('table')
    const tbody = table?.querySelector('tbody')
    const emptyRow = tbody?.querySelector('tr')
    expect(emptyRow).not.toBeNull()
    expect(emptyRow?.textContent).toContain('无数据')
  })

  it('honours a custom emptyLabel', () => {
    act(() =>
      root.render(
        <DataTable<Row>
          columns={makeColumns()}
          rows={[]}
          caption="Screener"
          emptyLabel="No results"
        />,
      ),
    )
    const table = container.querySelector('table')
    expect(table?.textContent).toContain('No results')
    expect(table?.textContent).not.toContain('无数据')
  })
})

describe('DataTable — roving tabindex', () => {
  function focus(): string | null {
    const all = Array.from(container.querySelectorAll('tbody tr'))
    const f = all.find(tr => tr.getAttribute('tabindex') === '0')
    return f?.getAttribute('data-row-key') ?? null
  }

  function press(key: string, on?: Element): void {
    act(() => {
      const target =
        on ??
        (Array.from(container.querySelectorAll('tbody tr')).find(
          tr => tr.getAttribute('tabindex') === '0',
        ) as Element | undefined)
      target?.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true }),
      )
    })
  }

  it('only one row has tabIndex=0 at any time (initial render)', () => {
    const rows = makeRows(0, 5)
    act(() =>
      root.render(
        <DataTable<Row> columns={makeColumns()} rows={rows} caption="Screener" />,
      ),
    )
    expect(focus()).toBe('r0')
  })

  it('ArrowDown moves focus to the next row', () => {
    const rows = makeRows(0, 5)
    act(() =>
      root.render(
        <DataTable<Row> columns={makeColumns()} rows={rows} caption="Screener" />,
      ),
    )
    press('ArrowDown')
    expect(focus()).toBe('r1')
  })

  it('ArrowUp moves focus to the previous row', () => {
    const rows = makeRows(0, 5)
    act(() =>
      root.render(
        <DataTable<Row> columns={makeColumns()} rows={rows} caption="Screener" />,
      ),
    )
    // Move r0 → r2 (two ArrowDowns).
    press('ArrowDown')
    press('ArrowDown')
    // Then ArrowUp: r2 → r1.
    press('ArrowUp')
    expect(focus()).toBe('r1')
  })

  it('Home jumps focus to the first row', () => {
    const rows = makeRows(0, 5)
    act(() =>
      root.render(
        <DataTable<Row> columns={makeColumns()} rows={rows} caption="Screener" />,
      ),
    )
    press('End')
    expect(focus()).toBe('r4')
    press('Home')
    expect(focus()).toBe('r0')
  })

  it('End jumps focus to the last row', () => {
    const rows = makeRows(0, 5)
    act(() =>
      root.render(
        <DataTable<Row> columns={makeColumns()} rows={rows} caption="Screener" />,
      ),
    )
    press('End')
    expect(focus()).toBe('r4')
  })

  it('ArrowDown at the last row clamps focus (does not wrap)', () => {
    const rows = makeRows(0, 3)
    act(() =>
      root.render(
        <DataTable<Row> columns={makeColumns()} rows={rows} caption="Screener" />,
      ),
    )
    press('End')
    press('ArrowDown')
    expect(focus()).toBe('r2')
  })
})

describe('DataTable — focus stability across streaming updates', () => {
  function focus(): string | null {
    const all = Array.from(container.querySelectorAll('tbody tr'))
    const f = all.find(tr => tr.getAttribute('tabindex') === '0')
    return f?.getAttribute('data-row-key') ?? null
  }

  it('keeps focus on the same logical row when the rows array is replaced', () => {
    const initial = makeRows(0, 5)
    act(() =>
      root.render(
        <DataTable<Row> columns={makeColumns()} rows={initial} caption="Screener" />,
      ),
    )
    // r0 → r1 → r2
    act(() => {
      Array.from(container.querySelectorAll('tbody tr'))
        .find(tr => tr.getAttribute('tabindex') === '0')
        ?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
        )
    })
    act(() => {
      Array.from(container.querySelectorAll('tbody tr'))
        .find(tr => tr.getAttribute('tabindex') === '0')
        ?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
        )
    })

    // Stream update: new array, same ids, refreshed prices.
    const streamed = makeRows(0, 5).map(row => ({
      ...row,
      price: row.price + 0.25,
      pct: row.pct + 0.01,
    }))
    act(() =>
      root.render(
        <DataTable<Row> columns={makeColumns()} rows={streamed} caption="Screener" />,
      ),
    )
    expect(focus()).toBe('r2')
  })

  it('falls back to the first row when the previously focused key is gone', () => {
    const initial = makeRows(0, 5)
    act(() =>
      root.render(
        <DataTable<Row> columns={makeColumns()} rows={initial} caption="Screener" />,
      ),
    )
    act(() => {
      Array.from(container.querySelectorAll('tbody tr'))
        .find(tr => tr.getAttribute('tabindex') === '0')
        ?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
        )
    })

    // Stream update shrinks the set: r0..r2 only — r4 is gone.
    const shrunk = makeRows(0, 3)
    act(() =>
      root.render(
        <DataTable<Row> columns={makeColumns()} rows={shrunk} caption="Screener" />,
      ),
    )
    expect(focus()).toBe('r0')
  })
})

describe('DataTable — row activation', () => {
  it('Enter on a focused row fires onRowActivate', () => {
    const activatedRows: Row[] = []
    const onActivate = (row: Row) => {
      activatedRows.push(row)
    }
    const rows = makeRows(0, 3)
    act(() =>
      root.render(
        <DataTable<Row>
          columns={makeColumns()}
          rows={rows}
          caption="Screener"
          onRowActivate={onActivate}
        />,
      ),
    )
    act(() => {
      Array.from(container.querySelectorAll('tbody tr'))
        .find(tr => tr.getAttribute('tabindex') === '0')
        ?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
        )
    })
    expect(activatedRows.at(-1)?.id).toBe('r0')
  })

  it('Space on a focused row fires onRowActivate', () => {
    const activatedRows: Row[] = []
    const onActivate = (row: Row) => {
      activatedRows.push(row)
    }
    const rows = makeRows(0, 3)
    act(() =>
      root.render(
        <DataTable<Row>
          columns={makeColumns()}
          rows={rows}
          caption="Screener"
          onRowActivate={onActivate}
        />,
      ),
    )
    // r0 → r1
    act(() => {
      Array.from(container.querySelectorAll('tbody tr'))
        .find(tr => tr.getAttribute('tabindex') === '0')
        ?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
        )
    })
    act(() => {
      Array.from(container.querySelectorAll('tbody tr'))
        .find(tr => tr.getAttribute('tabindex') === '0')
        ?.dispatchEvent(
          new KeyboardEvent('keydown', { key: ' ', bubbles: true }),
        )
    })
    expect(activatedRows.at(-1)?.id).toBe('r1')
  })

  it('click on a row fires onRowActivate', () => {
    const activatedRows: Row[] = []
    const onActivate = (row: Row) => {
      activatedRows.push(row)
    }
    const rows = makeRows(0, 3)
    act(() =>
      root.render(
        <DataTable<Row>
          columns={makeColumns()}
          rows={rows}
          caption="Screener"
          onRowActivate={onActivate}
        />,
      ),
    )
    act(() => {
      const trs = Array.from(container.querySelectorAll('tbody tr'))
      trs[2].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(activatedRows.at(-1)?.id).toBe('r2')
  })

  it('without onRowActivate, keyboard events do NOT trigger any side effect', () => {
    // D-002 trade-lock contract: clicks/Enter/Space do nothing when
    // the panel does not opt in to row activation.
    const rows = makeRows(0, 3)
    act(() =>
      root.render(
        <DataTable<Row> columns={makeColumns()} rows={rows} caption="Positions" />,
      ),
    )
    expect(() => {
      act(() => {
        const focused = Array.from(container.querySelectorAll('tbody tr')).find(
          tr => tr.getAttribute('tabindex') === '0',
        )
        focused?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
        )
        focused?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
    }).not.toThrow()
    const all = Array.from(container.querySelectorAll('tbody tr'))
    const focused = all.filter(tr => tr.getAttribute('tabindex') === '0')
    expect(focused.length).toBe(1)
  })
})

describe('DataTable — per-row class hook', () => {
  it('getRowClassName composes extra classes alongside internal state classes', () => {
    const rows = makeRows(0, 2)
    act(() =>
      root.render(
        <DataTable<Row>
          columns={makeColumns()}
          rows={rows}
          caption="Option Chain"
          getRowClassName={row => (row.id === 'r1' ? 'opt-itm' : undefined)}
        />,
      ),
    )
    const trs = Array.from(container.querySelectorAll('tbody tr'))
    expect(trs[0].className).not.toContain('opt-itm')
    expect(trs[1].className).toContain('opt-itm')
  })
})

describe('DataTable — selected row', () => {
  it('selected row has aria-selected=true', () => {
    const rows = makeRows(0, 3)
    act(() =>
      root.render(
        <DataTable<Row>
          columns={makeColumns()}
          rows={rows}
          caption="Screener"
          selectedKey="r1"
        />,
      ),
    )
    const trs = Array.from(container.querySelectorAll('tbody tr'))
    expect(trs[0].getAttribute('aria-selected')).toBeNull()
    expect(trs[1].getAttribute('aria-selected')).toBe('true')
    expect(trs[2].getAttribute('aria-selected')).toBeNull()
  })
})