// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { OrderBook } from '@katanaview/chart'
import { dec } from '@katanaview/ledger'
import { useDirectoryView } from '../../connections/sources/data-sources'
import { useNow } from '../../ui/use-now'
import { Button } from '../../ui/Button'
import { NumberInput } from '../../ui/NumberInput'
import { TextInput } from '../../ui/TextInput'
import { SearchSelect } from '../../ui/SearchSelect'
import { StatStrip } from '../../ui/StatStrip'
import { ListTable } from '../kit/table/ListTable'
import { canCross, copyDepth, spotCross, type Quotes } from './spot-cross'
import type { Source } from './use-book'

// 首段复用当前订单簿的原始档位，另一段只在试算打开时订阅同一行情源。
function useSecondBook(main: Source, symbol?: string) {
  const [latest, setLatest] = useState<{ symbol: string; book: Quotes | null }>()
  const current = useEffectEvent(() => main.feed)
  useEffect(() => {
    const feed = current()
    if (!symbol || !feed.subscribeDepth) return
    let stream = new OrderBook()
    let disposed = false
    const stop = feed.subscribeDepth(
      { symbol },
      (update) => {
        if (disposed) return
        stream.apply(update)
        setLatest({ symbol, book: copyDepth(stream) })
      },
      (online) => {
        if (!online && !disposed) {
          stream = new OrderBook()
          setLatest({ symbol, book: null })
        }
      },
    )
    return () => {
      disposed = true
      stop()
    }
  }, [main.source.id, symbol])
  return latest && latest.symbol === symbol ? latest.book : undefined
}

const number = (s: string | null) => (s === null ? '—' : dec(s).precision(10).toFixed())
export function SpotCross({ main, depth }: { main: Source; depth?: Quotes }) {
  const { t } = useLingui()
  const [other, setOther] = useState('')
  const [reverse, setReverse] = useState(false)
  const [amount, setAmount] = useState('1')
  const [fees, setFees] = useState(0)
  const primary = main.instrument
  const compatible = useDirectoryView().instruments.filter((item) => canCross(primary, item))
  const secondary = other ? compatible.find((item) => item.ref === other) : compatible[0]
  const second = useSecondBook(main, secondary?.ref)
  const now = useNow(500, main.source.now)
  const from = reverse ? secondary?.base : primary.base
  const to = reverse ? primary.base : secondary?.base
  const a = depth && { instrument: primary, book: depth }
  const b = secondary && second && { instrument: secondary, book: second }
  const quote = a && b ? spotCross(reverse ? b : a, reverse ? a : b, amount.trim(), String(fees), now) : null
  const issues = {
    input: t`请输入正数数量和有效费率`,
    waiting: t`等待两边盘口`,
    stale: t`盘口超过 5 秒未更新或时间异常，暂停试算`,
    invalid: t`盘口价格或数量异常`,
    pair: t`需要同场所、同计价币的现货`,
  }
  const message = !compatible.length
    ? t`这个场所没有同计价币的其他现货`
    : !secondary
      ? t`请重新选择兑换品种`
      : second === null
        ? t`第二个盘口已断线`
        : !quote
          ? issues.waiting
          : quote.issue
            ? issues[quote.issue]
            : null
  const change = (item: string) => {
    setOther(item)
    if (reverse) setAmount('')
  }
  return (
    <section className="kc-ob-scroll" aria-label={t`合成兑换试算`}>
      <div className="kc-book-tools">
        <strong>
          {from} → {primary.quote} → {to ?? '—'}
        </strong>
        <Button
          size="sm"
          onClick={() => {
            setReverse(!reverse)
            setAmount('')
          }}
        >{t`交换方向`}</Button>
      </div>
      <div className="kc-book-tools">
        <SearchSelect
          label={t`兑换品种`}
          value={secondary?.ref ?? null}
          onValue={change}
          options={compatible.map((s) => ({ id: s.ref, text: s.code, keywords: [s.base, s.venue] }))}
          placeholder={t`选择品种`}
          searchPlaceholder={t`搜索现货`}
          empty={t`没有可用交易对`}
          width={145}
        />
        {t`每段假设费用`}{' '}
        <NumberInput
          size="sm"
          width={85}
          unit="bp"
          label={t`每段假设费用`}
          value={fees}
          min={0}
          max={9999}
          step={0.1}
          onValue={setFees}
        />
      </div>
      <div className="kc-book-tools">
        {t`换出数量`}{' '}
        <TextInput
          size="sm"
          inputMode="decimal"
          aria-label={t`换出数量`}
          value={amount}
          onChange={(event) => setAmount(event.currentTarget.value)}
        />{' '}
        {from}
      </div>
      {message ? (
        <p role="status">{message}</p>
      ) : (
        quote &&
        !quote.issue && (
          <>
            <StatStrip
              label={t`兑换估算`}
              items={[
                { id: 'output', label: t`预计收到`, value: number(quote.buy.received), hint: to },
                { id: 'rate', label: t`已换部分汇率`, value: number(quote.rate), hint: to + '/' + from },
                { id: 'remainder', label: t`中间币剩余`, value: number(quote.buy.left), hint: primary.quote },
              ]}
            />
            <ListTable
              label={t`两段兑换明细`}
              rows={[quote.sell, quote.buy]}
              rowId={(r) => r.instrument}
              columns={[
                { id: 'asset', label: t`方向`, width: 124, cell: (r) => r.from + ' → ' + r.to },
                { id: 'price', label: t`盘口均价`, width: 90, align: 'end', cell: (r) => number(r.price) },
                { id: 'depth', label: t`档数`, width: 50, align: 'end', cell: (r) => String(r.count) },
                { id: 'spent', label: t`消耗`, width: 98, align: 'end', cell: (r) => number(r.spent) },
                { id: 'fee', label: t`费用`, width: 88, align: 'end', cell: (r) => number(r.fee) },
                { id: 'received', label: t`收到`, width: 100, align: 'end', cell: (r) => number(r.received) },
                { id: 'left', label: t`未换出`, width: 98, align: 'end', cell: (r) => number(r.left) },
              ]}
            />
            {quote.sell.below || quote.buy.below ? (
              <p role="status">{t`未达到最小下单量，未换出的部分保留在原币种。`}</p>
            ) : (
              (quote.sell.left !== '0' || quote.buy.left !== '0') && (
                <p role="status">{t`受档位数量或交易步长限制，剩余数量没有继续兑换。`}</p>
              )
            )}
          </>
        )
      )}
      <p>{t`仅按可见挂单试算。费用从每段收到的币种扣除，未核对可用余额，不会发单。`}</p>
    </section>
  )
}
