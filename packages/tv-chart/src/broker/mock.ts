import {
  ConnectionStatus,
  OrderStatus,
  OrderType,
  Side,
  type AccountId,
  type AccountManagerInfo,
  type Execution,
  type IBrokerConnectionAdapterHost,
  type IBrokerTerminal,
  type InstrumentInfo,
  type IWatchedValue,
  type Order,
  type PlaceOrderResult,
  type Position,
  type PreOrder,
} from './types';

export interface MockBrokerConfig {
  /** Account display title shown in the Account Manager. */
  accountTitle?: string;
  /** Starting cash balance; equity = balance + open P/L. */
  startingBalance?: number;
  /** Per-symbol mark price used for fills / P&L when no quote has arrived. */
  marks?: Record<string, number>;
  /** Equity/P&L push interval, ms. */
  tickMs?: number;
}

const DEFAULT_MARKS: Record<string, number> = {
  'BTC-USDT-SWAP.OKX': 65000,
  'ETH-USDT-SWAP.OKX': 3200,
  'SOL-USDT-SWAP.OKX': 150,
  'BNB-USDT-SWAP.OKX': 600,
};

/**
 * Self-contained in-memory broker for the Trading Terminal demo. No backend,
 * no k-atana — orders match against a synthetic mark price and positions net
 * locally. Implements the `IBrokerTerminal` surface the widget drives and pushes
 * state back through the Trading Host (`orderUpdate` / `executionUpdate` /
 * `positionUpdate` / `equityUpdate` / `plUpdate`).
 *
 * IMPORTANT — host wiring timing (reverse-engineered from TT v31 bundles):
 * The host's push methods (connectionStatusUpdate / orderUpdate / positionUpdate
 * / executionUpdate / plUpdate / equityUpdate / domUpdate ...) all delegate to
 * the host's internal `_adapter`, which TT only sets AFTER this factory returns
 * (via `setBrokerConnectionAdapter`, called from the broker-adapter ctor). So
 * NOTHING in this function body may synchronously call a host push method, or it
 * dereferences an undefined `_adapter` and the whole broker creation rejects with
 * "Broker broker creation error: Cannot read properties of undefined (reading
 * 'connectionStatusUpdate')". The initial connection state is established by TT
 * reading our synchronous `connectionStatus()` getter during wiring — returning
 * `Connected` there is sufficient; we never push connection status here.
 * Only `host.factory` is safe at construction (returns a fresh object that does
 * not touch `_adapter`).
 *
 * Matching rules:
 * - Market order  -> fills immediately at the mark; emits execution + filled
 *   order + position update.
 * - Limit order   -> parked as `Working`; emitted via `orderUpdate`.
 */
export function createMockBroker(
  host: IBrokerConnectionAdapterHost,
  config: MockBrokerConfig = {},
): IBrokerTerminal {
  const accountTitle = config.accountTitle ?? 'Mock Account';
  const marks = { ...DEFAULT_MARKS, ...config.marks };
  const tickMs = config.tickMs ?? 1500;
  const startingBalance = config.startingBalance ?? 100000;

  const orders = new Map<string, Order>();
  const positions = new Map<string, Position>(); // keyed by symbol (single-account netting)
  const executions: Execution[] = [];
  const balance = startingBalance;
  let seq = 0;
  // Host equity/PL delegates are created lazily by TT the first time the broker's
  // subscribeEquity() is called — pushing before that dereferences an undefined
  // delegate ("Cannot read properties of undefined (reading 'fireSubscription')").
  // Gate every host equity/PL push behind this flag; run the loop only while subscribed.
  let equitySubscribed = false;
  let equityTimer: ReturnType<typeof setInterval> | undefined;

  const nextId = (prefix: string) => `${prefix}_${++seq}`;
  const markOf = (symbol: string) => marks[symbol] ?? 100;

  // Account Manager summary watched values: single instances (created via
  // host.factory, safe at construction), updated in pushEquity so balance/equity
  // flow into the AM summary row instead of being dead values.
  const balanceWv: IWatchedValue<number> = host.factory.createWatchedValue<number>(balance);
  const equityWv: IWatchedValue<number> = host.factory.createWatchedValue<number>(balance);

  // --- P&L / equity ---

  const positionPL = (p: Position): number => {
    const mark = markOf(p.symbol);
    return (mark - p.avgPrice) * p.qty * p.side;
  };

  const openPL = (): number => {
    let pl = 0;
    for (const p of positions.values()) pl += positionPL(p);
    return pl;
  };

  /**
   * Push equity / per-position P&L to the host. MUST NOT run synchronously during
   * the factory (host `_adapter` not wired yet) — only from the deferred kick /
   * subscribeEquity / post-fill.
   */
  const pushEquity = (): void => {
    const equity = balance + openPL();
    // Our own watched values (AM summary) are always safe to update.
    balanceWv.setValue(balance);
    equityWv.setValue(equity);
    // Host pushes require TT to have wired the equity/PL delegates via subscribeEquity.
    if (!equitySubscribed) return;
    host.equityUpdate(equity);
    for (const p of positions.values()) host.plUpdate(p.id, positionPL(p));
  };

  // --- order fill / position netting ---

  const applyFill = (symbol: string, side: Side, qty: number, price: number): void => {
    const exec: Execution = {
      symbol,
      price,
      qty,
      side,
      time: Date.now(),
      commission: +(price * qty * 0.0005).toFixed(4),
    };
    executions.push(exec);
    host.executionUpdate(exec);

    const signed = qty * side;
    const existing = positions.get(symbol);
    if (!existing) {
      const pos: Position = {
        id: symbol,
        symbol,
        qty: Math.abs(signed),
        side,
        avgPrice: price,
        updateTime: Date.now(),
      };
      positions.set(symbol, pos);
      host.positionUpdate(pos);
      return;
    }

    const prevSigned = existing.qty * existing.side;
    const netSigned = prevSigned + signed;
    if (netSigned === 0) {
      positions.delete(symbol);
      host.positionUpdate({ ...existing, qty: 0, updateTime: Date.now() });
      return;
    }

    const sameDirection = Math.sign(prevSigned) === Math.sign(signed);
    // Adding to the position averages the entry; reducing/flipping keeps avg
    // until the side flips, then resets to the fill price.
    const avgPrice = sameDirection
      ? (existing.avgPrice * existing.qty + price * qty) / (existing.qty + qty)
      : Math.sign(netSigned) === Math.sign(prevSigned)
        ? existing.avgPrice
        : price;
    const next: Position = {
      id: symbol,
      symbol,
      qty: Math.abs(netSigned),
      side: netSigned > 0 ? Side.Buy : Side.Sell,
      avgPrice: +avgPrice.toFixed(4),
      updateTime: Date.now(),
    };
    positions.set(symbol, next);
    host.positionUpdate(next);
  };

  // --- IBrokerTerminal ---

  const accountManagerInfo = (): AccountManagerInfo => ({
    accountTitle,
    summary: [
      { text: 'Balance', wValue: balanceWv, formatter: 'fixed' },
      { text: 'Equity', wValue: equityWv, formatter: 'fixed' },
    ],
    orderColumns: [
      { id: 'symbol', label: 'Symbol', dataFields: ['symbol'] },
      { id: 'side', label: 'Side', dataFields: ['side'], formatter: 'side' },
      { id: 'qty', label: 'Qty', dataFields: ['qty'], formatter: 'fixed' },
      { id: 'limitPrice', label: 'Limit', dataFields: ['limitPrice'], formatter: 'formatPrice' },
      { id: 'status', label: 'Status', dataFields: ['status'], formatter: 'status' },
    ],
    positionColumns: [
      { id: 'symbol', label: 'Symbol', dataFields: ['symbol'] },
      { id: 'side', label: 'Side', dataFields: ['side'], formatter: 'side' },
      { id: 'qty', label: 'Qty', dataFields: ['qty'], formatter: 'fixed' },
      { id: 'avgPrice', label: 'Avg', dataFields: ['avgPrice'], formatter: 'formatPrice' },
    ],
    pages: [],
  });

  const broker: IBrokerTerminal = {
    connectionStatus: () => ConnectionStatus.Connected,
    chartContextMenuActions: async () => [],
    isTradable: async () => true,
    orders: async () => Array.from(orders.values()),
    // History page is disabled via supportOrdersHistory:false, but implement it
    // anyway so flipping that flag never crashes the Account Manager.
    ordersHistory: async () => [],
    positions: async () => Array.from(positions.values()),
    executions: async (symbol: string) => executions.filter((e) => e.symbol === symbol),
    accountsMetainfo: async () => [{ id: 'mock' as AccountId, name: accountTitle }],
    currentAccount: () => 'mock' as AccountId,
    accountManagerInfo,

    symbolInfo: async (symbol: string): Promise<InstrumentInfo> => ({
      qty: { min: 0.001, max: 1000, step: 0.001, default: 1 },
      pipValue: 1,
      pipSize: 0.01,
      minTick: 0.01,
      description: symbol,
      type: 'crypto',
      currency: 'USDT',
    }),

    placeOrder: async (pre: PreOrder): Promise<PlaceOrderResult> => {
      const id = nextId('o');
      const side = pre.side;
      const qty = pre.qty;

      if (pre.type === OrderType.Market) {
        const price = markOf(pre.symbol);
        const filled: Order = {
          id,
          symbol: pre.symbol,
          type: OrderType.Market,
          side,
          qty,
          status: OrderStatus.Filled,
          filledQty: qty,
          avgPrice: price,
          updateTime: Date.now(),
        };
        orders.set(id, filled);
        applyFill(pre.symbol, side, qty, price);
        host.orderUpdate(filled);
        pushEquity();
        return { orderId: id };
      }

      // Limit / stop / stop-limit -> park as working.
      const working: Order = {
        id,
        symbol: pre.symbol,
        type: pre.type,
        side,
        qty,
        status: OrderStatus.Working,
        filledQty: 0,
        ...(pre.limitPrice !== undefined ? { limitPrice: pre.limitPrice } : {}),
        ...(pre.stopPrice !== undefined ? { stopPrice: pre.stopPrice } : {}),
        ...(pre.stopType !== undefined ? { stopType: pre.stopType } : {}),
        updateTime: Date.now(),
      };
      orders.set(id, working);
      host.orderUpdate(working);
      return { orderId: id };
    },

    modifyOrder: async (order: Order): Promise<void> => {
      const existing = orders.get(order.id);
      if (!existing) return;
      const next: Order = { ...existing, ...order, updateTime: Date.now() };
      orders.set(order.id, next);
      host.orderUpdate(next);
    },

    cancelOrder: async (orderId: string): Promise<void> => {
      const existing = orders.get(orderId);
      if (!existing) return;
      const next: Order = { ...existing, status: OrderStatus.Canceled, updateTime: Date.now() };
      orders.set(orderId, next);
      host.orderUpdate(next);
    },

    closePosition: async (positionId: string): Promise<void> => {
      const pos = positions.get(positionId);
      if (!pos) return;
      // Close = opposite-side market fill for the full quantity.
      const closeSide: Side = pos.side === Side.Buy ? Side.Sell : Side.Buy;
      applyFill(pos.symbol, closeSide, pos.qty, markOf(pos.symbol));
      pushEquity();
    },

    // The order ticket builds its custom-field models from this; a valid (empty)
    // options object is the well-defined "no custom fields" case.
    getOrderDialogOptions: async () => ({ customFields: [] }),

    // TT calls this when it wants live equity/PL — now the host delegates exist.
    subscribeEquity: () => {
      equitySubscribed = true;
      pushEquity();
      if (!equityTimer) equityTimer = setInterval(pushEquity, tickMs);
    },
    unsubscribeEquity: () => {
      equitySubscribed = false;
      if (equityTimer) { clearInterval(equityTimer); equityTimer = undefined; }
    },
  };

  // No construction-time host activity at all. Connection state is read from the
  // synchronous connectionStatus() getter during wiring; equity/PL only flow once
  // TT calls subscribeEquity (which starts the loop). This avoids both the
  // unwired-_adapter crash and the unwired-equity-delegate ("fireSubscription") crash.
  return broker;
}
