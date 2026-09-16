import type { DOMData } from "../broker/types";
import type { TvDatafeed } from "../types";

/** Datafeed extended with the read-only Depth-of-Market seam used by dom_widget. */
export interface TvTradingDatafeed extends TvDatafeed {
  subscribeDepth(symbol: string, callback: (data: DOMData) => void): string;
  unsubscribeDepth(uid: string): void;
}
