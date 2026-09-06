// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LimitUpLadderPanel } from './limit-up-ladder'

let container: HTMLDivElement
let root: Root

const ladder = {
  records: [
    {
      boards: 2,
      count: 2,
      stocks: [
        { symbol: '000002.SZ', name: '万科A', close: 12.3, changePct: 9.98, boards: 2 },
        { symbol: '600000.SS', name: '浦发银行', close: 8.11, changePct: 10.02, boards: 2, status: '换手板' },
      ],
    },
    {
      boards: 3,
      count: 1,
      stocks: [{ symbol: '600519.SS', name: '贵州茅台', close: 1700.5, changePct: 10.0, boards: 3 }],
    },
  ],
  fetchedAt: 1_700_000_000_000,
  source: 'TSP 涨停梯队 · A 股研究数据',
  status: 'ok',
  dropped: 0,
} as const

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200 })
}

function findButton(text: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find((button) => button.textContent?.includes(text))
}

async function selectValue(ariaLabel: string, value: string) {
  const select = container.querySelector<HTMLSelectElement>(`select[aria-label="${ariaLabel}"]`)
  expect(select).not.toBeNull()
  await act(async () => {
    select!.value = value
    select!.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(ladder)))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('LimitUpLadderPanel', () => {
  it('渲染来源、更新时间、连板分组与情绪摘要', async () => {
    await act(async () => root.render(<LimitUpLadderPanel symbol="600519.SS" />))
    await act(async () => {})

    expect(container.textContent).toContain('TSP 涨停梯队 · A 股研究数据')
    expect(container.textContent).toContain('更新于')
    expect(container.textContent).toContain('已更新')

    // 情绪摘要：总家数 = 各 tier count 之和，最高连板 = 最大 boards
    expect(container.textContent).toContain('总家数 3')
    expect(container.textContent).toContain('最高连板 3板')
    expect(container.textContent).toContain('3板 1 · 2板 2')

    const tierTitles = [...container.querySelectorAll('h3')].map((node) => node.textContent)
    expect(tierTitles).toEqual(['3板', '2板'])

    expect(container.textContent).toContain('600519.SS')
    expect(container.textContent).toContain('贵州茅台')
    expect(container.textContent).toContain('600000.SS')
    expect(container.textContent).toContain('浦发银行')
    expect(container.textContent).toContain('+10.02%')
    expect(container.textContent).toContain('换手板')
  })

  it('点击成员用成员代码切换主组', async () => {
    const onSelect = vi.fn()
    await act(async () => root.render(<LimitUpLadderPanel symbol="600519.SS" onSelect={onSelect} />))
    await act(async () => {})

    const member = findButton('万科A')
    expect(member).toBeDefined()
    await act(async () => member!.click())
    expect(onSelect).toHaveBeenCalledWith('000002.SZ')
  })

  it('单个梯队成员超过上限时先折叠，展开后渲染全部', async () => {
    const wideTier = {
      ...ladder,
      records: [
        {
          boards: 1,
          count: 30,
          stocks: Array.from({ length: 30 }, (_, index) => ({
            symbol: `60${String(index).padStart(4, '0')}.SS`,
            name: `一板${index}`,
            close: 10 + index,
            changePct: 10 - index * 0.01,
            boards: 1,
          })),
        },
      ],
    }
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(wideTier)))
    await act(async () => root.render(<LimitUpLadderPanel symbol="600519.SS" />))
    await act(async () => {})

    expect(container.querySelectorAll('button[title^="切换主组至"]')).toHaveLength(24)
    expect(container.textContent).toContain('还有 6 家')

    const expand = container.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')
    expect(expand).not.toBeNull()
    await act(async () => expand!.click())
    expect(container.querySelectorAll('button[title^="切换主组至"]')).toHaveLength(30)
    expect(container.textContent).not.toContain('还有 6 家')
    expect(container.querySelector('button[aria-expanded="true"]')).not.toBeNull()
  })

  it('空态与错误态可区分，错误态不回落 fixture 且可重试', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ ...ladder, records: [], status: 'empty', fetchedAt: null })),
    )
    await act(async () => root.render(<LimitUpLadderPanel symbol="600519.SS" />))
    await act(async () => {})

    expect(container.textContent).toContain('当日暂无涨停梯队数据')
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).not.toContain('未显示本地 fixture')

    await act(async () => root.unmount())
    root = createRoot(container)
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(jsonResponse(ladder))
    vi.stubGlobal('fetch', fetchMock)
    await act(async () => root.render(<LimitUpLadderPanel symbol="600519.SS" />))
    await act(async () => {})

    const alert = container.querySelector('[role="alert"]')
    expect(alert?.textContent).toContain('涨停梯队数据暂不可用')
    expect(alert?.textContent).toContain('未显示本地 fixture')
    expect(container.textContent).not.toContain('当日暂无涨停梯队数据')

    await act(async () => findButton('重试')!.click())
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).toContain('贵州茅台')
  })

  it('部分数据显示 warning 并仍渲染已有梯队', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ ...ladder, status: 'partial', dropped: 2, warning: '已丢弃 2 条非法梯队记录' })),
    )
    await act(async () => root.render(<LimitUpLadderPanel symbol="600519.SS" />))
    await act(async () => {})

    expect(container.textContent).toContain('部分数据')
    expect(container.textContent).toContain('已丢弃 2 条非法梯队记录')
    expect(container.textContent).toContain('贵州茅台')
    expect(container.textContent).toContain('TSP 涨停梯队 · A 股研究数据')
  })

  it('非 A 股交易品种显式不适用：不读 TSP、不显示任何梯队', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(ladder))
    vi.stubGlobal('fetch', fetchMock)
    await act(async () => root.render(<LimitUpLadderPanel symbol="BTCUSDT" />))
    await act(async () => {})

    expect(fetchMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('不适用于当前交易品种')
    expect(container.textContent).toContain('BTCUSDT')
    expect(container.textContent).toContain('未显示本地 fixture')
    expect(container.querySelector('select[aria-label="梯队方向"]')).toBeNull()
    expect(container.textContent).not.toContain('TSP 涨停梯队 · A 股研究数据')
  })

  it('方向切到跌停时请求带 direction=down 并写回 config', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(ladder))
    vi.stubGlobal('fetch', fetchMock)
    // 无 onConfigChange：本地 state 兜底，工具栏照常可用
    await act(async () => root.render(<LimitUpLadderPanel symbol="600519.SS" />))
    await act(async () => {})
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('view=tsp-limit-up')
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('direction=up')

    await selectValue('梯队方向', 'down')
    await act(async () => {})
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('direction=down')
    expect(container.querySelector('h2')?.textContent).toBe('跌停梯队')

    // 有 onConfigChange：受控，工具栏改动写回 config
    await act(async () => root.unmount())
    root = createRoot(container)
    const onConfigChange = vi.fn()
    await act(async () =>
      root.render(
        <LimitUpLadderPanel
          symbol="600519.SS"
          config={{ refreshSeconds: '60' }}
          onConfigChange={onConfigChange}
        />,
      ),
    )
    await act(async () => {})
    await selectValue('梯队方向', 'down')
    expect(onConfigChange).toHaveBeenCalledWith({ refreshSeconds: '60', direction: 'down' })
  })

  it('盘中按刷新间隔周期重读，手动模式不建定时器，刷新按钮可强制重读', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const withFourthBoard = {
      ...ladder,
      records: [
        ...ladder.records,
        {
          boards: 4,
          count: 1,
          stocks: [{ symbol: '300750.SZ', name: '宁德时代', close: 210.4, changePct: 19.98, boards: 4 }],
        },
      ],
      fetchedAt: 1_700_000_600_000,
    }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(ladder))
      .mockResolvedValue(jsonResponse(withFourthBoard))
    vi.stubGlobal('fetch', fetchMock)

    await act(async () => root.render(<LimitUpLadderPanel symbol="600519.SS" config={{ refreshSeconds: '15' }} />))
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(container.textContent).not.toContain('宁德时代')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(container.textContent).toContain('宁德时代')
    expect([...container.querySelectorAll('h3')].map((node) => node.textContent)).toEqual(['4板', '3板', '2板'])

    // 手动模式：推进 60 秒不再读取，但「刷新」按钮仍能强制重读
    await act(async () => root.unmount())
    root = createRoot(container)
    fetchMock.mockClear()
    await act(async () => root.render(<LimitUpLadderPanel symbol="600519.SS" config={{ refreshSeconds: '0' }} />))
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await act(async () => findButton('刷新')!.click())
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
