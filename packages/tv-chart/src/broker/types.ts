// Curated subset of the TradingView Trading Terminal Broker API contract
// (`vendor/charting_library/broker-api.d.ts`, 2.7k+ lines). Same philosophy as
// `src/types.ts`: hand-pick the surface our mock broker actually drives so
// consumers get strict IntelliSense without dragging in the giant ambient .d.ts.
// Field names + signatures are kept aligned with the vendored declarations.

// --- Enums (as const objects + value unions; keeps `isolatedModules` happy and
// avoids `const enum` pitfalls in a source-level package). Numeric values match
// the vendor enums exactly so the values cross the widget boundary correctly. ---

export const Side = { Buy: 1, Sell: -1 } as const;
export type Side = (typeof Side)[keyof typeof Side];

export const OrderType = { Limit: 1, Market: 2, Stop: 3, StopLimit: 4 } as const;
export type OrderType = (typeof OrderType)[keyof typeof OrderType];

export const OrderStatus = {
  Canceled: 1,
  Filled: 2,
  Inactive: 3,
  Placing: 4,
  Rejected: 5,
  Working: 6,
} as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

export const StopType = { StopLoss: 0, TrailingStop: 1, GuaranteedStop: 2 } as const;
export type StopType = (typeof StopType)[keyof typeof StopType];

export const PriceType = { Limit: 1, Stop: 2 } as const;
export type PriceType = (typeof PriceType)[keyof typeof PriceType];

export const ConnectionStatus = {
  Connected: 1,
  Connecting: 2,
  Disconnected: 3,
  Error: 4,
} as const;
export type ConnectionStatus = (typeof ConnectionStatus)[keyof typeof ConnectionStatus];

// --- Order / position / execution shapes (subset of the vendor interfaces) ---

/** Output of the Order Ticket; input to `placeOrder`. Subset of `PreOrder`. */
export interface PreOrder {
  symbol: string;
  type: OrderType;
  side: Side;
  qty: number;
  stopType?: StopType;
  stopPrice?: number;
  limitPrice?: number;
  takeProfit?: number;
  stopLoss?: number;
  isClose?: boolean;
}

/** A placed/working order. Subset of `PlacedOrderBase` (the `Order` union member we emit). */
export interface Order {
  id: string;
  symbol: string;
  type: OrderType;
  side: Side;
  qty: number;
  status: OrderStatus;
  filledQty?: number;
  avgPrice?: number;
  limitPrice?: number;
  stopPrice?: number;
  stopType?: StopType;
  takeProfit?: number;
  stopLoss?: number;
  updateTime?: number;
}

/** An open position. Subset of `PositionBase`. */
export interface Position {
  id: string;
  symbol: string;
  qty: number;
  side: Side;
  avgPrice: number;
  updateTime?: number;
}

/** A single fill. Subset of `Execution`. */
export interface Execution {
  symbol: string;
  price: number;
  qty: number;
  side: Side;
  time: number;
  commission?: number;
}

/** Depth of Market level. asks/bids arrays must be sorted by `price` ascending. */
export interface DOMLevel {
  price: number;
  volume: number;
}

/** Depth of Market payload pushed via `subscribeDepth` / `host.domUpdate`. */
export interface DOMData {
  snapshot: boolean;
  asks: DOMLevel[];
  bids: DOMLevel[];
}

// --- Account-manager / broker-config metadata (minimal usable subsets) ---

/** Subset of `BrokerConfigFlags` — the flags our mock toggles. */
export interface BrokerConfigFlags {
  supportPositions?: boolean;
  supportClosePosition?: boolean;
  supportLevel2Data?: boolean;
  supportPLUpdate?: boolean;
  supportEditAmount?: boolean;
  supportModifyOrderPrice?: boolean;
  showQuantityInsteadOfAmount?: boolean;
  supportOrdersHistory?: boolean;
  supportMarketBrackets?: boolean;
}

/** Passed to the widget via `broker_config`. Subset of `SingleBrokerMetaInfo`. */
export interface SingleBrokerMetaInfo {
  configFlags: BrokerConfigFlags;
}

/** Subset of `AccountManagerColumnBase` — enough to render the AM tables. */
export interface AccountManagerColumn {
  label: string;
  formatter?: string;
  id?: string;
  dataFields: string[];
  notSortable?: boolean;
}

/** A summary field shown above the Account Manager pages. Subset. */
export interface AccountManagerSummaryField {
  text: string;
  wValue: IWatchedValueReadonly<unknown>;
  formatter?: string;
}

/** Subset of `AccountManagerInfo` — the minimum to build the panel. */
export interface AccountManagerInfo {
  accountTitle: string;
  summary: AccountManagerSummaryField[];
  orderColumns: AccountManagerColumn[];
  positionColumns?: AccountManagerColumn[];
  pages: unknown[];
}

/** Per-symbol info for the Order Ticket / DOM widget. Subset of `InstrumentInfo`. */
export interface InstrumentInfo {
  qty: { min: number; max: number; step: number; default?: number };
  pipValue: number;
  pipSize: number;
  minTick: number;
  description: string;
  type?: string;
  currency?: string;
}

/** Account id + display name. Subset of `AccountMetainfo` (id is a branded string in vendor). */
export interface AccountMetainfo {
  id: string;
  name: string;
}

/** Trading-quote realtime payload. Subset of `TradingQuotes`. */
export interface TradingQuotes {
  trade?: number;
  bid?: number;
  ask?: number;
  spread?: number;
}

export interface IsTradableResult {
  tradable: boolean;
  reason?: string;
}

export interface PlaceOrderResult {
  orderId?: string;
}

/** Reason payload when entering a disconnected status. Subset of `DisconnectionInfo`. */
export interface DisconnectionInfo {
  message?: string;
}

// --- Host-side primitives (factory creates these; we only consume the surface) ---

/** Readonly watched value. Subset of vendor `IWatchedValueReadonly`. */
export interface IWatchedValueReadonly<T> {
  value(): T;
}

/** Mutable watched value used for Account Manager summary fields. Subset of `IWatchedValue`. */
export interface IWatchedValue<T> extends IWatchedValueReadonly<T> {
  setValue(value: T, forceUpdate?: boolean): void;
}

/** Subset of `IDelegate` — fire-only is all the AM tables need from us. */
export interface IDelegate<TFunc extends (...args: never[]) => void> {
  fire: TFunc;
  subscribe(obj: object | null, callback: TFunc): void;
  unsubscribe(obj: object | null, callback: TFunc): void;
}

/** Subset of `IBrokerConnectionAdapterFactory` we touch from the mock broker. */
export interface IBrokerConnectionAdapterFactory {
  createDelegate<T extends (...args: never[]) => void>(): IDelegate<T>;
  createWatchedValue<T>(value?: T): IWatchedValue<T>;
}

/**
 * The Trading Host. We list only the push methods the mock broker calls back
 * into. The real host exposes far more (see vendor `IBrokerConnectionAdapterHost`).
 */
export interface IBrokerConnectionAdapterHost {
  factory: IBrokerConnectionAdapterFactory;
  connectionStatusUpdate(status: ConnectionStatus, info?: DisconnectionInfo): void;
  orderUpdate(order: Order): void;
  orderPartialUpdate(id: string, orderChanges: Partial<Order>): void;
  positionUpdate(position: Position, isHistoryUpdate?: boolean): void;
  executionUpdate(execution: Execution): void;
  realtimeUpdate(symbol: string, data: TradingQuotes): void;
  plUpdate(positionId: string, pl: number): void;
  equityUpdate(equity: number): void;
  domUpdate(symbol: string, data: DOMData): void;
  showNotification?(title: string, text: string, notificationType?: number): void;
}

/**
 * The Broker API the widget drives. Required methods + the optional ones our
 * mock implements. Aligned with vendor `IBrokerTerminal`
 * (= `IBrokerCommon` + `IBrokerAccountInfo` + trading methods).
 */
/** Branded account id (TT uses Nominal<string,'AccountID'>). Cast strings with `as AccountId`. */
export type AccountId = string & { readonly __brand: 'AccountId' };

export interface IBrokerTerminal {
  // IBrokerCommon
  connectionStatus(): ConnectionStatus;
  chartContextMenuActions(context: unknown, options?: unknown): Promise<unknown[]>;
  isTradable(symbol: string): Promise<boolean | IsTradableResult>;
  orders(): Promise<Order[]>;
  ordersHistory?(): Promise<Order[]>;
  positions(): Promise<Position[]>;
  executions(symbol: string): Promise<Execution[]>;
  symbolInfo(symbol: string): Promise<InstrumentInfo>;
  accountManagerInfo(): AccountManagerInfo;
  // IBrokerAccountInfo
  accountsMetainfo(): Promise<AccountMetainfo[]>;
  currentAccount(): string;
  // Trading
  placeOrder(order: PreOrder, confirmId?: string): Promise<PlaceOrderResult>;
  modifyOrder(order: Order, confirmId?: string): Promise<void>;
  cancelOrder(orderId: string): Promise<void>;
  closePosition?(positionId: string, amount?: number): Promise<void>;
  // Level 2 / Order Ticket support
  subscribeEquity?(): void;
  unsubscribeEquity?(): void;
  /** Order-ticket custom-field options; TT reads custom-field models off this. */
  getOrderDialogOptions?(symbol: string): Promise<unknown>;
}
