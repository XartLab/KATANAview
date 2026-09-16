import type { ExecutionGateway } from "../../../../lib/execution-gateway";
import type { OrderIntent, RiskGateVerdict } from "../../../../lib/risk-gate";
import {
  ConnectionStatus,
  OrderType,
  Side,
  type AccountManagerInfo,
  type AccountMetainfo,
  type Execution,
  type IBrokerConnectionAdapterHost,
  type IBrokerTerminal,
  type InstrumentInfo,
  type Order,
  type PlaceOrderResult,
  type PreOrder,
} from "./types";

/** Configuration for the deliberately account-less TV321 broker seam. */
export interface GatewayBrokerConfig {
  /** Symbol used for account-less cancel/close intents when TV gives no symbol. */
  defaultSymbol?: string;
  /** Display-only label; it does not identify or connect a trading account. */
  accountName?: string;
}

/** The error surfaced to TradingView when RiskGate rejects a mutation. */
export class GatewayBrokerRejectedError extends Error {
  readonly verdict: RiskGateVerdict;
  readonly intent: OrderIntent;

  constructor(verdict: RiskGateVerdict, intent: OrderIntent) {
    super(verdict.reason);
    this.name = "GatewayBrokerRejectedError";
    this.verdict = verdict;
    this.intent = intent;
  }
}

const READ_ONLY_REASON = "TV321 broker seam is read-only: no trading account is connected";
const DEFAULT_SYMBOL = "TV321_UNSCOPED";
const DEFAULT_ACCOUNT_NAME = "TV321 read-only (no account)";

function sideOf(side: Side): "buy" | "sell" {
  return side === Side.Buy ? "buy" : "sell";
}

function intentForOrder(pre: PreOrder, fallbackSymbol: string): OrderIntent {
  let kind: OrderIntent["kind"];
  if (pre.isClose) kind = "flatten";
  else if (pre.takeProfit !== undefined) kind = "takeProfit";
  else if (pre.stopLoss !== undefined) kind = "stopLoss";
  else if (pre.type === OrderType.Market) kind = "market";
  else if (pre.type === OrderType.Limit) kind = "limit";
  else kind = "stopLoss";

  const price = pre.limitPrice ?? pre.stopPrice;
  return {
    kind,
    symbol: pre.symbol || fallbackSymbol,
    side: sideOf(pre.side),
    qty: pre.qty,
    ...(price !== undefined ? { price } : {}),
  };
}

function intentForModify(order: Order, fallbackSymbol: string): OrderIntent {
  const price = order.limitPrice ?? order.stopPrice;
  return {
    kind:
      order.type === OrderType.Market
        ? "market"
        : order.type === OrderType.Limit
          ? "limit"
          : "stopLoss",
    symbol: order.symbol || fallbackSymbol,
    side: sideOf(order.side),
    qty: order.qty,
    ...(price !== undefined ? { price } : {}),
  };
}

/**
 * Build a TV Trading Terminal broker factory backed only by ExecutionGateway.
 *
 * This adapter intentionally has no transport, credential, account, or order
 * store. Reads are empty/account-less and every TV mutation is converted to an
 * intent tagged `tv_terminal`, submitted to the gateway, then rejected. The
 * final rejection is deliberate even if a future gateway implementation ever
 * returns a non-rejected verdict: this seam cannot execute anything itself.
 */
export function createGatewayBrokerFactory(
  gateway: Pick<ExecutionGateway, "submit">,
  config: GatewayBrokerConfig = {},
): (host: IBrokerConnectionAdapterHost) => IBrokerTerminal {
  const fallbackSymbol = config.defaultSymbol ?? DEFAULT_SYMBOL;
  const accountName = config.accountName ?? DEFAULT_ACCOUNT_NAME;

  return (host) => {
    // Creating a watched value is the only host factory operation needed for the
    // account-manager contract. No host update is emitted by this adapter.
    const accountManagerInfo = (): AccountManagerInfo => ({
      accountTitle: accountName,
      summary: [{ text: "Trading", wValue: host.factory.createWatchedValue("disabled") }],
      orderColumns: [],
      positionColumns: [],
      pages: [],
    });

    const rejectMutation = (intent: OrderIntent): never => {
      const verdict = gateway.submit("tv_terminal", intent);
      throw new GatewayBrokerRejectedError(verdict, intent);
    };

    const broker = {
      connectionStatus: () => ConnectionStatus.Disconnected,
      chartContextMenuActions: async () => [],
      isTradable: async () => ({ tradable: false, reason: READ_ONLY_REASON }),
      orders: async () => [],
      ordersHistory: async () => [],
      positions: async () => [],
      executions: async (): Promise<Execution[]> => [],
      accountsMetainfo: async (): Promise<AccountMetainfo[]> => [],
      currentAccount: () => "",
      accountManagerInfo,
      symbolInfo: async (symbol: string): Promise<InstrumentInfo> => ({
        qty: { min: 0.001, max: 1000, step: 0.001, default: 1 },
        pipValue: 1,
        pipSize: 0.01,
        minTick: 0.01,
        description: symbol,
      }),
      placeOrder: async (pre: PreOrder): Promise<PlaceOrderResult> =>
        rejectMutation(intentForOrder(pre, fallbackSymbol)),
      modifyOrder: async (order: Order): Promise<void> =>
        rejectMutation(intentForModify(order, fallbackSymbol)),
      cancelOrder: async (): Promise<void> =>
        rejectMutation({ kind: "cancelAll", symbol: fallbackSymbol }),
      closePosition: async (): Promise<void> =>
        rejectMutation({ kind: "flatten", symbol: fallbackSymbol }),
      reversePosition: async (): Promise<void> =>
        rejectMutation({ kind: "reverse", symbol: fallbackSymbol }),
      getOrderDialogOptions: async () => ({ customFields: [] }),
    };
    return broker;
  };
}

/** Extract the canonical TV intent mapping for contract tests and integrations. */
export const toGatewayIntent = intentForOrder;
