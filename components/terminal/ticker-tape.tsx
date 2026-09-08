"use client";

import { fmtPct, fmtPrice, type IndexQuote } from "@/lib/market-data";

function TapeItems({ indices }: { indices: IndexQuote[] }) {
  return (
    <>
      {indices.map((ix) => {
        const up = ix.changePct >= 0;
        return (
          <span className="tape-item md-typescale-label-large" role="listitem" key={ix.symbol}>
            <span className="tape-name">{ix.name}</span>
            <span className="tape-price">{fmtPrice(ix.price)}</span>
            <span className={up ? "value-up" : "value-down"}>
              {up ? "▲" : "▼"} {fmtPct(ix.changePct)}
            </span>
          </span>
        );
      })}
    </>
  );
}

export function TickerTape({ indices }: { indices: IndexQuote[] }) {
  // 静态行情条：不做自动位移（tasks.md:57 禁止 ticker auto-travel）。
  // 内容超宽时由用户横向滚动，因此不再需要为无缝循环准备的第二份副本。
  return (
    <div className="ticker-tape" aria-label="全球指数行情">
      <div className="tape-track" role="list">
        <TapeItems indices={indices} />
      </div>
    </div>
  );
}
