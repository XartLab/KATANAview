//! Backtest broker for `strategy()` scripts, ported from `PineBrokerEmulator*.swift`. A plain
//! value type the runtime keeps inside its per-bar state.

use super::{OpenTrade, RejectedEntry, Ruin, StrategyReport, StrategySettings, Trade};
use crate::model::Kline;
use crate::pine::PriceTick;
pub mod targets;

pub const EPSILON: f64 = 1e-12;
/// TradingView takes four times the quantity that covers the shortfall in one margin call.
const MARGIN_CALL_MULTIPLE: f64 = 4.0;
/// The smallest quantity a margin call counts in (it truncates to the instrument's minimum size,
/// which the engine does not know; 1e-8 is the finest crypto size).
pub const DEFAULT_QUANTITY_STEP: f64 = 1e-8;
/// An equity at or below this share of the initial capital is zero.
const RUIN_SHARE: f64 = 1e-9;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum OrderKind {
    Entry,
    Order,
    Exit,
    Close,
    CloseAll,
}

/// How an order in an OCA group (the orders sharing an `oca_name`) reacts when another of them fills.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum OcaKind {
    /// The other orders of the group are cancelled.
    Cancel,
    /// The other orders of the group shrink by the quantity that filled, and go when none is left.
    Reduce,
}

/// A limit a risk rule measures, in money or as a percentage of the equity it is measured from.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum RiskLimit {
    Cash(f64),
    PercentOfEquity(f64),
}

impl RiskLimit {
    /// Whether a fall of `loss` from an equity of `peak` has reached the limit.
    fn reached(self, loss: f64, peak: f64) -> bool {
        match self {
            Self::Cash(amount) => loss >= amount - EPSILON,
            Self::PercentOfEquity(percent) => {
                peak > 0.0 && loss / peak * 100.0 >= percent - EPSILON
            }
        }
    }
}

/// What the script's `strategy.risk.*` calls set. Each call states its rule afresh, so the values
/// are simply the latest.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct RiskRules {
    /// `allow_entry_in`: Some(true) allows only long entries, Some(false) only short ones.
    pub allowed_direction: Option<bool>,
    /// `max_position_size`: the most contracts a position may hold.
    pub max_position_size: Option<f64>,
    pub max_drawdown: Option<RiskLimit>,
    pub max_intraday_loss: Option<RiskLimit>,
    pub max_intraday_filled_orders: Option<usize>,
    pub max_consecutive_loss_days: Option<usize>,
}

/// Whether a risk rule has stopped the strategy.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Halt {
    Running,
    /// Until the day ends (`max_intraday_loss`, `max_intraday_filled_orders`).
    ForTheDay,
    /// For good (`max_drawdown`, `max_cons_loss_days`).
    Forever,
}

/// What the broker keeps of the trading day a risk rule measures.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Day {
    number: i64,
    start_equity: f64,
    peak_equity: f64,
    last_equity: f64,
    fills: usize,
}

impl OrderKind {
    pub fn is_entry_like(self) -> bool {
        matches!(self, Self::Entry | Self::Order)
    }
}

/// Identifies one entry through amendments and its eventual fill, independent of priority.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub(super) struct EntryKey(usize);

#[derive(Clone, Debug, PartialEq)]
pub(super) struct Binding {
    entry: EntryKey,
    reduced: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Order {
    pub kind: OrderKind,
    pub id: String,
    pub is_long: bool,
    pub quantity: Option<f64>,
    pub quantity_percent: Option<f64>,
    pub limit: Option<f64>,
    pub stop: Option<f64>,
    /// `None` also protects additions to a covered position.
    pub from_entry: Option<String>,
    pub profit_ticks: Option<f64>,
    pub loss_ticks: Option<f64>,
    pub sequence: usize,
    pub(super) entry_key: EntryKey,
    pub(super) bindings: Vec<Binding>,
    /// `comment`: shown with the order's trade; an exit's `comment_profit` and `comment_loss` take
    /// its place when the profit or the loss level fills it.
    pub comment: String,
    pub comment_profit: Option<String>,
    pub comment_loss: Option<String>,
    /// The OCA group the order belongs to, and how it reacts to a fill of another member.
    pub oca: Option<(String, OcaKind)>,
}

impl Order {
    /// Fills at the next opportunity price instead of waiting for a level.
    pub fn is_market(&self) -> bool {
        match self.kind {
            OrderKind::Entry | OrderKind::Order => self.limit.is_none() && self.stop.is_none(),
            OrderKind::Close | OrderKind::CloseAll => true,
            OrderKind::Exit => false,
        }
    }

    fn bind(&mut self, entry: EntryKey) {
        if !self.bindings.iter().any(|b| b.entry == entry) {
            self.bindings.push(Binding { entry, reduced: false });
        }
    }

    fn covers(&self, trade: &OpenTrade) -> bool {
        self.bindings.iter().any(|b| b.entry == trade.entry_key && !b.reduced)
    }
}

/// The bar an order is being processed against.
#[derive(Clone, Debug)]
pub struct BarContext {
    pub bar: Kline,
    pub bar_index: usize,
    pub mintick: f64,
    // 试算只取持仓区间。0 开盘，1..3 是 price_path 的三段，4 收盘。价格不含滑点。
    point: (u8, f64),
}

#[derive(Clone, Debug)]
pub enum TriggerAction {
    FillEntry(Order, bool),
    /// A stop-limit entry's stop was crossed; it becomes a plain limit order.
    Activate(Order),
    Exit(usize, usize, bool),
    /// The price where the equity of the open position reaches zero.
    Ruin,
}

#[derive(Clone, Debug)]
pub struct Trigger {
    pub action: TriggerAction,
    pub price: f64,
    pub distance: f64,
    pub sequence: usize,
}

#[derive(Clone, Debug)]
pub struct Broker {
    pub settings: StrategySettings,
    pub open_trades: Vec<OpenTrade>,
    pub closed_trades: Vec<Trade>,
    pub net_profit: f64,
    pub orders: Vec<Order>,
    /// Last confirmed bar, after script cancellation/replacement and before close fills.
    pub close_intents: Vec<Order>,
    equity_curve: Vec<f64>,
    extremes: super::EquityExtremes,
    /// Highest bar-close equity seen so far, used by `strategy.risk.max_drawdown`.
    risk_peak_equity: f64,
    last_close: Option<f64>,
    tick: PriceTick,
    pub(crate) next_sequence: usize,
    pub(crate) total_fills: usize,
    batch_start: usize,
    next_entry: usize,
    pub risk: RiskRules,
    halt: Halt,
    day: Option<Day>,
    consecutive_loss_days: usize,
    /// The time zone the trading days are counted in (the exchange's).
    pub zone: Option<&'static str>,
    /// The market price the strategy is being run at (not a fill's price, which slippage moves): what
    /// the open trades are valued at when the account is checked for ruin.
    mark: f64,
    /// Set once the equity reached zero: nothing is opened after it.
    ruin: Option<Ruin>,
    rejected: Vec<RejectedEntry>,
    /// What a margin call's quantity is truncated to.
    pub quantity_step: f64,
}

impl Broker {
    pub fn new(settings: StrategySettings) -> Self {
        let initial_capital = settings.initial_capital;
        let extremes = super::EquityExtremes::starting_at(initial_capital);
        Self {
            settings,
            open_trades: Vec::new(),
            closed_trades: Vec::new(),
            net_profit: 0.0,
            orders: Vec::new(),
            close_intents: Vec::new(),
            equity_curve: Vec::new(),
            extremes,
            risk_peak_equity: initial_capital,
            last_close: None,
            tick: PriceTick::default(),
            next_sequence: 0,
            total_fills: 0,
            batch_start: 0,
            next_entry: 0,
            risk: RiskRules::default(),
            halt: Halt::Running,
            day: None,
            consecutive_loss_days: 0,
            zone: None,
            mark: 0.0,
            ruin: None,
            rejected: Vec::new(),
            quantity_step: DEFAULT_QUANTITY_STEP,
        }
    }

    // MARK: Position and equity

    /// Signed contracts: positive long, negative short.
    pub fn position_size(&self) -> f64 {
        self.open_trades
            .iter()
            .map(|trade| {
                if trade.is_long {
                    trade.quantity
                } else {
                    -trade.quantity
                }
            })
            .sum()
    }

    pub fn average_price(&self) -> f64 {
        let total: f64 = self.open_trades.iter().map(|trade| trade.quantity).sum();
        if total <= 0.0 {
            return 0.0;
        }
        self.open_trades
            .iter()
            .map(|trade| trade.entry_price * trade.quantity)
            .sum::<f64>()
            / total
    }

    fn open_entry_commission(&self) -> f64 {
        self.open_trades
            .iter()
            .map(|trade| trade.entry_commission)
            .sum()
    }

    /// Gross unrealized P&L of the open trades at `price`.
    pub fn open_profit(&self, price: f64) -> f64 {
        self.open_trades
            .iter()
            .map(|trade| {
                let direction = if trade.is_long { 1.0 } else { -1.0 };
                direction * (price - trade.entry_price) * trade.quantity
            })
            .sum()
    }

    pub fn equity(&self, price: f64) -> f64 {
        self.settings.initial_capital + self.net_profit + self.open_profit(price)
            - self.open_entry_commission()
    }

    pub fn record_equity(&mut self, close: f64) {
        self.last_close = Some(close);
        let equity = self.equity(close);
        self.equity_curve.push(equity);
        self.risk_peak_equity = self.risk_peak_equity.max(equity);
        self.extremes.observe(equity);
    }

    /// Ends the bar: its equity is recorded after every fill, and a risk rule's close made at the bar's
    /// end counts too, so when one fired the bar's point (and risk peak) are recorded again.
    pub fn finish_bar(&mut self, bar: &Kline, bar_index: usize, mintick: f64) {
        let before_risk_peak = self.risk_peak_equity;
        self.record_equity(bar.close);
        let trades = self.closed_trades.len();
        self.check_risk(bar, bar_index, mintick);
        if self.closed_trades.len() != trades {
            self.risk_peak_equity = before_risk_peak;
            self.equity_curve.pop();
            self.record_equity(bar.close);
        }
    }

    /// The equity curve's extremes up to the bar being run, whose equity at `price` is not recorded
    /// until the bar ends.
    pub fn equity_extremes(&self, price: f64) -> super::EquityExtremes {
        let mut extremes = self.extremes;
        extremes.observe(self.equity(price));
        extremes
    }

    pub fn report(&self) -> StrategyReport {
        StrategyReport {
            settings: self.settings.clone(),
            trades: self.closed_trades.clone(),
            open_trades: self.open_trades.clone(),
            equity: self.equity_curve.clone(),
            open_profit: self.open_profit(self.last_close.unwrap_or(0.0)) - self.open_entry_commission(),
            chart: crate::model::ChartKind::Standard,
            ruin: self.ruin.clone(),
            rejected: self.rejected.clone(),
        }
    }

    // MARK: Margin and ruin

    /// Capital currently held as margin by open trades (`entry_price * quantity * margin_ratio`).
    pub fn open_capital_held(&self) -> f64 {
        self.open_trades
            .iter()
            .map(|trade| trade.entry_price * trade.quantity * self.margin_ratio(trade.is_long))
            .sum()
    }

    /// The share of a position's value the account must hold for a position on this side.
    fn margin_ratio(&self, is_long: bool) -> f64 {
        let percent = if is_long {
            self.settings.margin_long
        } else {
            self.settings.margin_short
        };
        percent / 100.0
    }

    /// The equity the margin rules use: capital, realized profit and the open profit, with no
    /// commission of the open trades (TradingView's formula for margin calls leaves it out).
    fn margin_equity(&self, price: f64) -> f64 {
        self.settings.initial_capital + self.net_profit + self.open_profit(price)
    }

    /// TradingView's `strategy.margin_liquidation_price`: the price at which `margin_equity(p)`
    /// equals the required margin `ratio * p * |position|`, rounded down (long) or up (short)
    /// to `syminfo.mintick`. Returns `None` (`na`) when flat, when margin is disabled (0%),
    /// when the divisor is zero (e.g. long with 100% margin), or when the raw level is negative.
    pub fn margin_liquidation_price(&self) -> Option<f64> {
        let position = self.position_size();
        if position.abs() <= EPSILON {
            return None;
        }
        let is_long = position > 0.0;
        let ratio = self.margin_ratio(is_long);
        if ratio <= 0.0 {
            return None;
        }
        let direction = if is_long { 1.0 } else { -1.0 };
        let divisor = ratio - direction;
        if divisor.abs() <= EPSILON {
            return None;
        }
        let raw = ((self.settings.initial_capital + self.net_profit) / position.abs()
            - direction * self.average_price())
            / divisor;
        if !raw.is_finite() || raw < -1e-12 {
            return None;
        }
        let non_negative = raw.max(0.0);
        let rounded = if is_long {
            self.tick.floor_tick(non_negative)
        } else {
            self.tick.ceil_tick(non_negative)
        };
        Some(rounded.max(0.0))
    }

    /// Whether an entry of `added` more contracts on the order's side fits the account at `price`:
    /// the whole position afterwards needs `price × size × margin` of the equity. A script that
    /// writes `margin_long = 0` (or `margin_short`) is not checked. A turned down entry is noted.
    fn can_afford(&mut self, order: &Order, added: f64, price: f64, context: &BarContext) -> bool {
        let ratio = self.margin_ratio(order.is_long);
        if ratio <= 0.0 || added <= EPSILON {
            return true;
        }
        let held: f64 = self
            .open_trades
            .iter()
            .filter(|trade| trade.is_long == order.is_long)
            .map(|trade| trade.quantity)
            .sum();
        let needed = (held + added) * price * ratio;
        let available = self.margin_equity(price);
        if needed <= available + 1e-9 * needed.max(1.0) {
            return true;
        }
        self.rejected.push(RejectedEntry {
            bar: context.bar_index,
            time: context.bar.open_time,
            id: order.id.clone(),
            is_long: order.is_long,
            quantity: added,
            price,
            needed,
            available,
        });
        false
    }

    /// TradingView's margin call: when the equity falls short of the margin the position needs,
    /// four times the quantity that would cover the shortfall is closed at `price`, oldest trades
    /// first. The step-by-step formula is in the docs (Strategies, Margin and leverage).
    fn margin_call(&mut self, price: f64, context: &BarContext) {
        for _ in 0..16 {
            let position = self.position_size();
            if self.ruin.is_some() || position.abs() <= EPSILON || price <= 0.0 {
                return;
            }
            let is_long = position > 0.0;
            let ratio = self.margin_ratio(is_long);
            if ratio <= 0.0 {
                return;
            }
            let value = position.abs() * price;
            let available = self.margin_equity(price) - value * ratio;
            if available >= -1e-9 * value.max(1.0) {
                return;
            }
            let loss = available / ratio;
            let step = self.quantity_step.max(EPSILON);
            let cover = ((loss.abs() / price) / step).floor() * step;
            let size = (cover * MARGIN_CALL_MULTIPLE).min(position.abs());
            if size < step {
                return;
            }
            if self.close(
                &|trade| trade.is_long == is_long,
                Some(size),
                price,
                "Margin call",
                "",
                context,
            ) {
                self.note_fill();
            }
        }
    }

    /// The price at which the open position's equity reaches zero (the equity is linear in it).
    fn ruin_price(&self) -> Option<f64> {
        let size = self.position_size();
        if size.abs() <= EPSILON {
            return None;
        }
        let spent: f64 = self
            .open_trades
            .iter()
            .map(|trade| {
                let direction = if trade.is_long { 1.0 } else { -1.0 };
                direction * trade.entry_price * trade.quantity
            })
            .sum();
        let base =
            self.settings.initial_capital + self.net_profit - spent - self.open_entry_commission();
        Some(-base / size)
    }

    /// Stops the strategy when the equity at `price` is zero or less: everything closes there and
    /// nothing opens afterwards. Returns whether the strategy has stopped.
    fn check_ruin(&mut self, price: f64, context: &BarContext) -> bool {
        self.mark = price;
        if self.ruin.is_some() {
            return true;
        }
        if self.equity(price) <= RUIN_SHARE * self.settings.initial_capital {
            self.go_broke(price, context);
            return true;
        }
        false
    }

    /// Closes everything at `price` and stops. What is still owed beyond the capital (the price
    /// jumped past the point where the equity was zero, or commission at it) is not charged: it is
    /// added back to the last closed trade, so the net profit is at least the capital lost entirely.
    fn go_broke(&mut self, price: f64, context: &BarContext) {
        self.orders.clear();
        let _ = self.settle(&|_| true, None, price, "Ruined", "", context);
        let left = self.settings.initial_capital + self.net_profit;
        let mut short = 0.0;
        if left < 0.0 {
            short = -left;
        }
        if let Some(last) = self.closed_trades.last_mut() {
            last.profit -= left;
            self.net_profit -= left;
        }
        if short <= RUIN_SHARE * self.settings.initial_capital {
            short = 0.0;
        }
        self.extremes
            .record_closed(self.settings.initial_capital + self.net_profit);
        self.ruin = Some(Ruin {
            bar: context.bar_index,
            time: context.bar.open_time,
            short,
        });
    }

    /// The checks at a price the bar's path passes through: ruin first, then a margin call.
    fn at_vertex(&mut self, price: f64, context: &BarContext) -> bool {
        self.mark = price;
        if self.check_ruin(price, context) {
            return true;
        }
        self.margin_call(price, context);
        self.ruin.is_some()
    }

    // MARK: Risk rules

    /// The number of the trading day `millis` falls in, in the broker's zone.
    fn local_day(&self, millis: i64) -> i64 {
        let offset = crate::pine::time::zone_offset_secs(self.zone, millis);
        (millis + offset * 1_000).div_euclid(86_400_000)
    }

    /// Starts a new trading day when the bar opens in one: the last day's result counts towards the
    /// run of losing days, and a halt that lasted the day is lifted.
    fn roll_day(&mut self, open_time: i64) {
        let number = self.local_day(open_time);
        if self.day.is_some_and(|day| day.number == number) {
            return;
        }
        let start_equity = match self.day {
            Some(previous) => {
                if previous.last_equity < previous.start_equity - EPSILON {
                    self.consecutive_loss_days += 1;
                } else {
                    self.consecutive_loss_days = 0;
                }
                previous.last_equity
            }
            None => self.settings.initial_capital,
        };
        self.day = Some(Day {
            number,
            start_equity,
            peak_equity: start_equity,
            last_equity: start_equity,
            fills: 0,
        });
        if self.halt == Halt::ForTheDay {
            self.halt = Halt::Running;
        }
    }

    /// Counts a filled order against the day's limit and total fill counter.
    fn note_fill(&mut self) {
        self.total_fills += 1;
        if let Some(day) = self.day.as_mut() {
            day.fills += 1;
        }
    }

    /// After the bar's equity is known: stops the strategy when a risk rule's limit has been reached.
    /// Stopping cancels every pending order and closes every open trade at the bar's close.
    pub fn check_risk(&mut self, bar: &Kline, bar_index: usize, mintick: f64) {
        if self.ruin.is_some() {
            return;
        }
        self.mark = bar.close;
        let equity = self.equity(bar.close);
        let Some(day) = self.day.as_mut() else {
            return;
        };
        day.peak_equity = day.peak_equity.max(equity);
        day.last_equity = equity;
        let day = *day;
        if self.halt == Halt::Forever {
            return;
        }
        let drawdown = self.risk_peak_equity - equity;
        let forever = self
            .risk
            .max_drawdown
            .is_some_and(|limit| limit.reached(drawdown, self.risk_peak_equity))
            || self.risk.max_consecutive_loss_days.is_some_and(|days| {
                // Today counts when it is a loss so far.
                let today = usize::from(equity < day.start_equity - EPSILON);
                days > 0 && self.consecutive_loss_days + today >= days
            });
        let for_the_day = self.halt == Halt::Running
            && (self
                .risk
                .max_intraday_loss
                .is_some_and(|limit| limit.reached(day.peak_equity - equity, day.peak_equity))
                || self
                    .risk
                    .max_intraday_filled_orders
                    .is_some_and(|count| day.fills >= count));
        let halt = if forever {
            Halt::Forever
        } else if for_the_day {
            Halt::ForTheDay
        } else {
            return;
        };
        self.orders.clear();
        let context = BarContext {
            point: (4, bar.close),
            bar: bar.clone(),
            bar_index,
            mintick,
        };
        let _ = self.close(
            &|_| true,
            None,
            bar.close,
            "Close position order",
            "",
            &context,
        );
        self.halt = halt;
    }

    // MARK: Order book

    /// Placing an order with the id of a pending one of the same family replaces it.
    pub fn place(&mut self, mut order: Order) {
        // A risk rule has stopped the strategy: it can place nothing until the rule lets it. So has
        // running out of money, for good.
        if self.halt != Halt::Running || self.ruin.is_some() {
            return;
        }
        order.sequence = self.next_sequence;
        self.next_sequence += 1;
        // `retain` keeps what is true: drop the pending order this one replaces (same family and
        // id) and nothing else, so an exit placed beside a pending entry leaves the entry alone.
        let replaced = |other: &Order| match order.kind {
            OrderKind::Entry | OrderKind::Order => {
                other.kind.is_entry_like() && other.id == order.id
            }
            OrderKind::Exit => other.kind == OrderKind::Exit
                && other.id == order.id && other.from_entry == order.from_entry,
            OrderKind::Close => other.kind == OrderKind::Close && other.id == order.id,
            OrderKind::CloseAll => other.kind == OrderKind::CloseAll,
        };
        let previous = self.orders.iter().position(replaced).map(|i| self.orders.remove(i));
        if order.kind.is_entry_like() {
            order.entry_key = previous.map_or_else(|| {
                let key = EntryKey(self.next_entry);
                self.next_entry += 1;
                key
            }, |old| old.entry_key);
        } else if order.kind == OrderKind::Exit {
            if let Some(old) = previous {
                order.bindings = old.bindings;
            }
            for trade in &self.open_trades {
                if order.from_entry.as_ref().is_none_or(|id| id == &trade.entry_id) {
                    order.bind(trade.entry_key);
                }
            }
            for pending in &self.orders {
                if pending.kind.is_entry_like() && order.from_entry.as_ref().is_none_or(|id| id == &pending.id) {
                    order.bind(pending.entry_key);
                }
            }
        }
        // An exit with no level at all cancels the previous one.
        if order.kind == OrderKind::Exit
            && order.stop.is_none()
            && order.limit.is_none()
            && order.profit_ticks.is_none()
            && order.loss_ticks.is_none()
        {
            return;
        }
        self.orders.push(order);
    }

    pub fn cancel(&mut self, id: &str) {
        self.orders.retain(|order| order.id != id);
    }

    pub fn cancel_all(&mut self) {
        self.orders.clear();
    }

    // MARK: Filling

    /// Records that the market reached `price` for every open trade and for strategy intrabar
    /// run-up and drawdown along the bar's OHLC path.
    fn touch(&mut self, price: f64) {
        if self.open_trades.is_empty() {
            return;
        }
        for trade in &mut self.open_trades {
            trade.highest_price = trade.highest_price.max(price);
            trade.lowest_price = trade.lowest_price.min(price);
        }
        let equity = self.equity(price);
        self.extremes.observe(equity);
    }

    pub fn process(&mut self, bar: Kline, bar_index: usize, mintick: f64) {
        let close = bar.close;
        self.roll_day(bar.open_time);
        if self.tick.size != mintick {
            self.tick = PriceTick::new(mintick);
        }
        if self.ruin.is_some() {
            self.last_close = Some(close);
            return;
        }
        if self.orders.is_empty() && self.open_trades.is_empty() {
            self.last_close = Some(close);
            return;
        }
        let open = bar.open;
        let mut context = BarContext {
            point: (0, open),
            bar,
            bar_index,
            mintick,
        };
        // A gap can take the position past zero before anything fills.
        if self.check_ruin(open, &context) {
            self.last_close = Some(close);
            return;
        }
        // A trade sees the prices up to the moment it leaves, in the order the path visits them: a
        // margin call or ruin at one vertex must not credit it with the vertices after it.
        self.touch(open);
        self.fill_market_orders(open, &context);
        if self.at_vertex(open, &context) {
            self.last_close = Some(close);
            return;
        }
        let path = Self::price_path(&context.bar);
        for index in 0..path.len().saturating_sub(1) {
            let end = path[index + 1];
            if self.fill_segment(path[index], end, index as u8 + 1, &mut context) {
                self.last_close = Some(close);
                return;
            }
            context.point = (index as u8 + 1, end);
            self.touch(end);
            if self.at_vertex(end, &context) {
                self.last_close = Some(close);
                return;
            }
        }
        self.finish_batch();
        self.last_close = Some(close);
    }

    /// Each trigger consumes a stop, an entry, or one exit/trade pair. At the open
    /// a stop may have been activated by the previous close before a gap back.
    /// `segment` is 1–3 for the bar's path and 4 for the closing tick; it dates each fill.
    fn fill_segment(&mut self, mut start: f64, end: f64, segment: u8, context: &mut BarContext) -> bool {
        loop {
            let opening = (segment == 1 && start == context.bar.open).then_some(context.bar_index);
            let Some(trigger) = self.next_trigger(start, end, opening) else {
                return false;
            };
            start = trigger.price;
            context.point = if segment == 1 && start == context.bar.open {
                (0, start)
            } else {
                (segment, start)
            };
            self.touch(start);
            self.apply(trigger, context);
            if self.check_ruin(start, context) {
                return true;
            }
        }
    }

    /// TradingView's intrabar assumption: price goes to the nearer extreme first.
    pub(crate) fn price_path(bar: &Kline) -> [f64; 4] {
        let toward_high_first = (bar.open - bar.high).abs() < (bar.open - bar.low).abs();
        if toward_high_first {
            [bar.open, bar.high, bar.low, bar.close]
        } else {
            [bar.open, bar.low, bar.high, bar.close]
        }
    }

    /// Starts bar processing for step-by-step `calc_on_order_fills` execution. Returns `None` when
    /// the bar has nothing to process or the account is already ruined at the open.
    pub(crate) fn begin_bar(
        &mut self,
        bar: Kline,
        bar_index: usize,
        mintick: f64,
    ) -> Option<BarContext> {
        let close = bar.close;
        self.roll_day(bar.open_time);
        if self.tick.size != mintick {
            self.tick = PriceTick::new(mintick);
        }
        if self.ruin.is_some() || (self.orders.is_empty() && self.open_trades.is_empty()) {
            self.last_close = Some(close);
            return None;
        }
        let open = bar.open;
        let context = BarContext {
            point: (0, open),
            bar,
            bar_index,
            mintick,
        };
        if self.check_ruin(open, &context) {
            self.last_close = Some(close);
            return None;
        }
        Some(context)
    }

    /// Processes the bar's opening tick (market fills, ruin, margin call). Returns `true` if ruined.
    pub(crate) fn process_open(&mut self, context: &BarContext) -> bool {
        let open = context.bar.open;
        self.touch(open);
        self.fill_market_orders(open, context);
        if self.at_vertex(open, context) {
            self.last_close = Some(context.bar.close);
            return true;
        }
        false
    }

    /// Finds the next price trigger along `[from, to]`, applying gap-at-open prior-close checks
    /// only to orders that existed before the bar began (`sequence < bar_first_sequence`).
    pub(crate) fn next_segment_trigger(
        &self,
        from: f64,
        to: f64,
        opening: Option<usize>,
        bar_first_sequence: usize,
    ) -> Option<Trigger> {
        self.next_trigger_with_cutoff(from, to, opening, bar_first_sequence)
    }

    /// Applies one segment trigger and returns `(trigger_price, ruined)`.
    pub(crate) fn apply_segment_trigger(
        &mut self,
        trigger: Trigger,
        segment: u8,
        context: &mut BarContext,
    ) -> (f64, bool) {
        let price = trigger.price;
        context.point = if segment == 1 && price == context.bar.open {
            (0, price)
        } else {
            (segment, price)
        };
        self.touch(price);
        self.apply(trigger, context);
        let ruined = self.check_ruin(price, context);
        if ruined {
            self.last_close = Some(context.bar.close);
        }
        (price, ruined)
    }

    /// Reaches a vertex `end` of segment `segment`, fills market orders placed strictly before this
    /// vertex (`sequence < market_before`), and checks ruin/margin call. Returns `true` if ruined.
    pub(crate) fn reach_vertex(
        &mut self,
        end: f64,
        segment: u8,
        market_before: usize,
        context: &mut BarContext,
    ) -> bool {
        context.point = (segment, end);
        self.touch(end);
        self.fill_market_orders_up_to(end, market_before, context);
        if self.at_vertex(end, context) {
            self.last_close = Some(context.bar.close);
            return true;
        }
        false
    }

    pub(crate) fn end_bar_process(&mut self, close: f64) {
        self.finish_batch();
        self.last_close = Some(close);
    }

    pub fn fill_orders_at_close(&mut self, bar: Kline, bar_index: usize, mintick: f64) {
        let close = bar.close;
        let mut context = BarContext {
            point: (4, close),
            bar,
            bar_index,
            mintick,
        };
        self.fill_market_orders(close, &context);
        // Orders submitted at the close can see only this tick, not the bar's earlier range.
        if self.ruin.is_none() && !self.fill_segment(close, close, 4, &mut context) {
            self.at_vertex(close, &context);
            self.finish_batch();
        }
    }

    fn fill_market_orders(&mut self, price: f64, context: &BarContext) {
        self.fill_market_orders_up_to(price, usize::MAX, context);
    }

    fn fill_market_orders_up_to(&mut self, price: f64, max_sequence: usize, context: &BarContext) {
        self.mark = price;
        let mut market: Vec<Order> = self
            .orders
            .iter()
            .filter(|order| order.is_market() && order.sequence < max_sequence)
            .cloned()
            .collect();
        market.sort_by_key(|order| order.sequence);
        if market.is_empty() {
            return;
        }
        self.orders
            .retain(|order| !(order.is_market() && order.sequence < max_sequence));
        for order in market {
            if self.ruin.is_some() {
                break;
            }
            match order.kind {
                OrderKind::Entry | OrderKind::Order => {
                    self.execute_entry(order, price, true, context);
                }
                OrderKind::Close => self.execute_close(order, price, context),
                OrderKind::CloseAll => self.execute_close_all(order, price, context),
                OrderKind::Exit => {}
            }
            self.check_ruin(price, context);
        }
    }

    fn finish_batch(&mut self) {
        // 市价单和价格单都撮合完，才按仍在持有或挂单的进场判断指令是否失效。
        self.batch_start = self.next_sequence;
        for i in (0..self.orders.len()).rev() {
            let (before, rest) = self.orders.split_at_mut(i);
            let (order, after) = rest.split_first_mut().unwrap();
            if order.kind != OrderKind::Exit {
                continue;
            }
            order.bindings.retain(|binding| {
                self.open_trades.iter().any(|t| t.entry_key == binding.entry)
                    || before.iter().chain(after.iter()).any(|o| o.kind.is_entry_like() && o.entry_key == binding.entry)
            });
            if order.bindings.is_empty() {
                self.orders.remove(i);
            }
        }
    }

    // MARK: Sizing and commission

    fn slipped(&self, price: f64, buying: bool, mintick: f64) -> f64 {
        let amount = self.settings.slippage as f64 * mintick;
        if buying {
            price + amount
        } else {
            price - amount
        }
    }

    /// The quantity an entry gets when the script gives none, if it filled at `price`.
    pub fn default_quantity(&self, price: f64) -> f64 {
        if price <= 0.0 {
            return 0.0;
        }
        match self.settings.quantity_type {
            super::QuantityType::Fixed => self.settings.quantity_value,
            super::QuantityType::Cash => self.settings.quantity_value / price,
            super::QuantityType::PercentOfEquity => {
                self.equity(price).max(0.0) * self.settings.quantity_value / 100.0 / price
            }
        }
    }

    fn commission(&self, quantity: f64, price: f64, charges_order: bool) -> f64 {
        match self.settings.commission_type {
            super::CommissionType::Percent => {
                quantity * price * self.settings.commission_value / 100.0
            }
            super::CommissionType::CashPerContract => quantity * self.settings.commission_value,
            super::CommissionType::CashPerOrder => {
                if charges_order {
                    self.settings.commission_value
                } else {
                    0.0
                }
            }
        }
    }

    // MARK: Orders that open

    fn execute_entry(
        &mut self,
        order: Order,
        raw_price: f64,
        use_slippage: bool,
        context: &BarContext,
    ) {
        if self.ruin.is_some() {
            return;
        }
        let price = if use_slippage {
            self.slipped(raw_price, order.is_long, context.mintick)
        } else {
            raw_price
        };
        let position = self.position_size();
        let opposes_position = if order.is_long {
            position < -EPSILON
        } else {
            position > EPSILON
        };

        match order.kind {
            OrderKind::Entry => {
                let mut filled = false;
                // `allow_entry_in`: an entry against the allowed direction only closes the other side.
                let forbidden = self
                    .risk
                    .allowed_direction
                    .is_some_and(|long| long != order.is_long);
                if opposes_position {
                    filled |= self.close(
                        &|trade| trade.is_long != order.is_long,
                        None,
                        price,
                        &order.id,
                        &order.comment,
                        context,
                    );
                    if self.ruin.is_some() {
                        return;
                    }
                } else if !forbidden {
                    let same_side = self
                        .open_trades
                        .iter()
                        .filter(|trade| trade.is_long == order.is_long)
                        .count();
                    if same_side >= self.settings.pyramiding.max(1) {
                        return;
                    }
                }
                let mut quantity = 0.0;
                if !forbidden {
                    quantity = order
                        .quantity
                        .unwrap_or_else(|| self.default_quantity(price));
                    // `max_position_size`: the position may not grow past it.
                    if let Some(most) = self.risk.max_position_size {
                        let held: f64 = self
                            .open_trades
                            .iter()
                            .filter(|trade| trade.is_long == order.is_long)
                            .map(|trade| trade.quantity)
                            .sum();
                        quantity = quantity.min((most - held).max(0.0));
                    }
                    if self.can_afford(&order, quantity, price, context) {
                        filled |= self.open(&order, quantity, price, context, !filled);
                    }
                }
                if filled {
                    self.note_fill();
                    self.apply_oca(&order, quantity, price);
                }
            }
            OrderKind::Order => {
                let mut remaining = order
                    .quantity
                    .unwrap_or_else(|| self.default_quantity(price));
                let total = remaining;
                let mut filled = false;
                if opposes_position {
                    let reduce = remaining.min(position.abs());
                    filled |= self.close(
                        &|trade| trade.is_long != order.is_long,
                        Some(reduce),
                        price,
                        &order.id,
                        &order.comment,
                        context,
                    );
                    remaining -= reduce;
                    if self.ruin.is_some() {
                        return;
                    }
                }
                if self.can_afford(&order, remaining, price, context) {
                    filled |= self.open(&order, remaining, price, context, !filled);
                }
                if filled {
                    self.note_fill();
                    self.apply_oca(&order, total, price);
                }
            }
            OrderKind::Exit | OrderKind::Close | OrderKind::CloseAll => {}
        }
    }

    // A reversal is one order. Its closing leg already paid any per-order fee.
    fn open(
        &mut self,
        order: &Order,
        quantity: f64,
        price: f64,
        context: &BarContext,
        charges_order: bool,
    ) -> bool {
        if self.ruin.is_some() || !quantity.is_finite() || quantity <= EPSILON {
            return false;
        }
        // 本批通用出场覆盖本批实际新开的每一笔。前批指令只向受保护仓位的加仓延伸。
        for exit in &mut self.orders {
            if exit.kind != OrderKind::Exit || exit.from_entry.is_some() {
                continue;
            }
            if exit.sequence >= self.batch_start
                || self.open_trades.iter().any(|t| exit.bindings.iter().any(|b| b.entry == t.entry_key))
            {
                exit.bind(order.entry_key);
            }
        }
        self.open_trades.push(OpenTrade {
            entry_key: order.entry_key,
            entry_id: order.id.clone(),
            entry_sequence: order.sequence,
            entry_point: context.point,
            entry_comment: order.comment.clone(),
            highest_price: price,
            lowest_price: price,
            is_long: order.is_long,
            quantity,
            initial_quantity: quantity,
            entry_bar: context.bar_index,
            entry_time: context.bar.open_time,
            entry_price: price,
            entry_commission: self.commission(quantity, price, charges_order),
        });
        true
    }

    /// Effective pending quantity of an OCA group member before a sibling fill reduces it.
    fn oca_order_quantity(&self, other: &Order, price: f64) -> Option<f64> {
        if other.kind.is_entry_like() {
            return Some(
                other
                    .quantity
                    .unwrap_or_else(|| self.default_quantity(price)),
            );
        }
        if other.kind == OrderKind::Exit {
            if let Some(quantity) = other.quantity {
                return Some(quantity);
            }
            let covered_open: f64 = self
                .open_trades
                .iter()
                .filter(|trade| other.covers(trade))
                .map(|trade| other.exit_quantity(trade))
                .sum();
            if covered_open > EPSILON {
                return Some(covered_open);
            }
            let covered_pending: f64 = self
                .orders
                .iter()
                .filter(|pending| {
                    pending.kind.is_entry_like()
                        && other
                            .bindings
                            .iter()
                            .any(|b| b.entry == pending.entry_key && !b.reduced)
                })
                .map(|pending| {
                    let q = pending
                        .quantity
                        .unwrap_or_else(|| self.default_quantity(price));
                    other.quantity_percent.map_or(q, |p| q * p / 100.0)
                })
                .sum();
            if covered_pending > EPSILON {
                return Some(covered_pending);
            }
        }
        None
    }

    /// Snapshots pending member quantities in an `OcaKind::Reduce` group prior to closing trades,
    /// so sibling exits sized by `qty_percent` or full open position reduce against their pre-fill size.
    fn oca_reduce_snapshot(&self, order: &Order, price: f64) -> Vec<(usize, f64)> {
        let Some((name, OcaKind::Reduce)) = order.oca.as_ref() else {
            return Vec::new();
        };
        self.orders
            .iter()
            .filter(|other| {
                other.sequence != order.sequence
                    && other
                        .oca
                        .as_ref()
                        .is_some_and(|(n, k)| n == name && *k == OcaKind::Reduce)
            })
            .filter_map(|other| {
                self.oca_order_quantity(other, price)
                    .map(|quantity| (other.sequence, quantity))
            })
            .collect()
    }

    fn apply_oca_with_snapshot(
        &mut self,
        order: &Order,
        filled: f64,
        snapshot: Option<Vec<(usize, f64)>>,
        price: f64,
    ) {
        let Some((name, kind)) = order.oca.as_ref() else {
            return;
        };
        match kind {
            OcaKind::Cancel => {
                self.orders.retain(|other| {
                    !other
                        .oca
                        .as_ref()
                        .is_some_and(|(n, k)| n == name && *k == OcaKind::Cancel)
                });
            }
            OcaKind::Reduce => {
                if filled <= EPSILON {
                    return;
                }
                let targets = snapshot.unwrap_or_else(|| self.oca_reduce_snapshot(order, price));
                for (sequence, quantity) in targets {
                    let left = quantity - filled;
                    if left <= EPSILON {
                        self.orders.retain(|other| other.sequence != sequence);
                    } else if let Some(other) = self
                        .orders
                        .iter_mut()
                        .find(|other| other.sequence == sequence)
                    {
                        other.quantity = Some(left);
                        other.quantity_percent = None;
                    }
                }
            }
        }
    }

    /// When an order of an OCA group fills `filled` contracts at `price`: the group's other pending
    /// members of the same OCA type are cancelled, or (for the reducing kind) shrink by the
    /// quantity that filled and go when none is left.
    fn apply_oca(&mut self, order: &Order, filled: f64, price: f64) {
        self.apply_oca_with_snapshot(order, filled, None, price);
    }

    // MARK: Orders that close

    fn execute_close(&mut self, order: Order, price: f64, context: &BarContext) {
        let matching: Vec<&OpenTrade> = self
            .open_trades
            .iter()
            .filter(|trade| trade.entry_id == order.id)
            .collect();
        let total: f64 = matching.iter().map(|trade| trade.quantity).sum();
        let quantity = order
            .quantity
            .or_else(|| order.quantity_percent.map(|p| total * p / 100.0));
        let is_long = matching.first().is_none_or(|trade| trade.is_long);
        let closed = self.close(
            &|trade| trade.entry_id == order.id,
            quantity,
            self.slipped(price, !is_long, context.mintick),
            &format!("Close entry(s) order {}", order.id),
            &order.comment,
            context,
        );
        if closed {
            self.note_fill();
        }
    }

    fn execute_close_all(&mut self, order: Order, price: f64, context: &BarContext) {
        let is_long = self.position_size() > 0.0;
        let closed = self.close(
            &|_| true,
            None,
            self.slipped(price, !is_long, context.mintick),
            &order.id,
            &order.comment,
            context,
        );
        if closed {
            self.note_fill();
        }
    }

    /// Closes up to `quantity` (None = everything) of the open trades `selects` chooses, then checks
    /// whether the strategy is out of money. Every exit goes through here (a plain close, the closing
    /// half of a reversal, stop and limit exits, a risk rule's close, a margin call, the fills at the
    /// bar's close) so none can leave the account below zero unnoticed.
    fn close(
        &mut self,
        selects: &impl Fn(&OpenTrade) -> bool,
        quantity: Option<f64>,
        price: f64,
        exit_id: &str,
        exit_comment: &str,
        context: &BarContext,
    ) -> bool {
        let closed = self.settle(selects, quantity, price, exit_id, exit_comment, context);
        if closed {
            self.extremes
                .record_closed(self.settings.initial_capital + self.net_profit);
        }
        // What is left is worth the market price, not the (slipped) price this part filled at.
        let mark = if self.mark > 0.0 { self.mark } else { price };
        self.check_ruin(mark, context);
        closed
    }

    /// The only place realized profit changes (`net_profit`), so the books stay consistent:
    ///
    /// - `net_profit` is the sum of the closed trades' profits;
    /// - once the strategy is ruined (`ruin` is set) nothing opens, so the number of trades never
    ///   grows after it, and the net profit is not below minus the capital;
    /// - `close` calls `check_ruin` right after, and `go_broke` is the only caller that does not
    ///   (it settles the rest at the zero-equity price itself).
    ///
    /// Closes up to `quantity` (None = everything) of the open trades `selects` chooses.
    fn settle(
        &mut self,
        selects: &impl Fn(&OpenTrade) -> bool,
        quantity: Option<f64>,
        price: f64,
        exit_id: &str,
        exit_comment: &str,
        context: &BarContext,
    ) -> bool {
        let mut remaining = quantity.unwrap_or(f64::INFINITY);
        let mut charged_order = false;
        let mut index = 0;
        while index < self.open_trades.len() && remaining > EPSILON {
            let mut trade = self.open_trades[index].clone();
            if !selects(&trade) {
                index += 1;
                continue;
            }
            // The price it closes at is one the trade has seen.
            trade.highest_price = trade.highest_price.max(price);
            trade.lowest_price = trade.lowest_price.min(price);
            let closing = trade.quantity.min(remaining);
            let entry_share = trade.entry_commission * (closing / trade.quantity);
            let exit_commission = self.commission(closing, price, !charged_order);
            charged_order = true;
            let direction = if trade.is_long { 1.0 } else { -1.0 };
            let profit =
                (price - trade.entry_price) * direction * closing - entry_share - exit_commission;
            let (max_runup, max_drawdown) = super::excursions(
                trade.is_long,
                trade.entry_price,
                closing,
                trade.highest_price,
                trade.lowest_price,
            );
            self.closed_trades.push(Trade {
                id: self.closed_trades.len() + 1,
                entry_id: trade.entry_id.clone(),
                entry_sequence: trade.entry_sequence,
                entry_point: trade.entry_point,
                exit_point: context.point,
                entry_comment: trade.entry_comment.clone(),
                exit_comment: exit_comment.to_owned(),
                max_runup,
                max_drawdown,
                exit_id: exit_id.to_owned(),
                is_long: trade.is_long,
                quantity: closing,
                entry_bar: trade.entry_bar,
                entry_time: trade.entry_time,
                entry_price: trade.entry_price,
                exit_bar: context.bar_index,
                exit_time: context.bar.open_time,
                exit_price: price,
                commission: entry_share + exit_commission,
                profit,
            });
            self.net_profit += profit;
            remaining -= closing;
            if closing >= trade.quantity - EPSILON {
                self.open_trades.remove(index);
            } else {
                self.open_trades[index].quantity -= closing;
                self.open_trades[index].entry_commission -= entry_share;
                index += 1;
            }
        }
        charged_order
    }

    // MARK: Triggers

    fn next_trigger(
        &self,
        from: f64,
        to: f64,
        opening: Option<usize>,
    ) -> Option<Trigger> {
        self.next_trigger_with_cutoff(from, to, opening, usize::MAX)
    }

    fn next_trigger_with_cutoff(
        &self,
        from: f64,
        to: f64,
        opening: Option<usize>,
        bar_first_sequence: usize,
    ) -> Option<Trigger> {
        let prior = opening.filter(|&bar| bar > 0).and_then(|_| self.last_close);
        let mut best: Option<Trigger> = None;
        for (order_index, order) in self.orders.iter().enumerate() {
            match order.kind {
                OrderKind::Entry | OrderKind::Order => {
                    let order_prior = prior.filter(|_| order.sequence < bar_first_sequence);
                    let candidate = entry_trigger(order, from, to, order_prior, self.tick);
                    if let Some(candidate) = candidate {
                        consider(&mut best, candidate);
                    }
                }
                OrderKind::Exit => {
                    for (index, trade) in self.open_trades.iter().enumerate() {
                        if !order.covers(trade) {
                            continue;
                        }
                        let (stop, limit) = exit_levels(order, trade, self.tick);
                        if let Some(stop) = stop
                            && let Some(hit) = stop_hit(
                                stop,
                                !trade.is_long,
                                from,
                                to,
                                opening
                                    .filter(|&bar| trade.entry_bar < bar)
                                    .and_then(|_| self.last_close),
                            )
                        {
                            consider(
                                &mut best,
                                Trigger {
                                    action: TriggerAction::Exit(order_index, index, true),
                                    price: hit.0,
                                    distance: hit.1,
                                    sequence: order.sequence,
                                },
                            );
                        }
                        if let Some(limit) = limit
                            && let Some(hit) = reach(limit, trade.is_long, from, to)
                        {
                            consider(
                                &mut best,
                                Trigger {
                                    action: TriggerAction::Exit(order_index, index, false),
                                    price: hit.0,
                                    distance: hit.1,
                                    sequence: order.sequence,
                                },
                            );
                        }
                    }
                }
                OrderKind::Close | OrderKind::CloseAll => {}
            }
        }
        // The equity runs out at a price of its own, on the way like a stop does.
        if self.ruin.is_none()
            && let Some(level) = self.ruin_price()
            && let Some(hit) = reach(level, self.position_size() < 0.0, from, to)
        {
            consider(
                &mut best,
                Trigger {
                    action: TriggerAction::Ruin,
                    price: hit.0,
                    distance: hit.1,
                    sequence: usize::MAX,
                },
            );
        }
        best
    }

    fn apply(&mut self, trigger: Trigger, context: &BarContext) {
        self.mark = trigger.price;
        match trigger.action {
            TriggerAction::Activate(order) => {
                if let Some(index) = self
                    .orders
                    .iter()
                    .position(|o| o.sequence == order.sequence)
                {
                    self.orders[index].stop = None;
                }
            }
            TriggerAction::FillEntry(order, via_stop) => {
                self.orders.retain(|o| o.sequence != order.sequence);
                self.execute_entry(order, trigger.price, via_stop, context);
            }
            TriggerAction::Exit(order_index, trade_index, via_stop) => {
                self.apply_exit(order_index, trade_index, via_stop, trigger.price, context);
            }
            TriggerAction::Ruin => self.go_broke(trigger.price, context),
        }
    }

    fn apply_exit(
        &mut self,
        order_index: usize,
        trade_index: usize,
        via_stop: bool,
        trigger_price: f64,
        context: &BarContext,
    ) {
        let mut order = self.orders.remove(order_index);
        let trade = &self.open_trades[trade_index];
        let entry = trade.entry_key;
        let requested = order.exit_quantity(trade);
        let price = if via_stop {
            self.slipped(trigger_price, !trade.is_long, context.mintick)
        } else {
            trigger_price
        };
        // The level that filled the order picks the comment: the loss level is the stop.
        let specific = if via_stop {
            order.comment_loss.as_ref()
        } else {
            order.comment_profit.as_ref()
        };
        let comment = specific.unwrap_or(&order.comment);
        let filled_qty = requested.min(trade.quantity);
        let partial = requested < trade.quantity;
        let oca_snapshot = self.oca_reduce_snapshot(&order, price);
        let closed = self.close(
            &|t| t.entry_key == entry,
            Some(filled_qty),
            price,
            &order.id,
            comment,
            context,
        );
        if closed {
            self.note_fill();
            if self.ruin.is_none() {
                self.apply_oca_with_snapshot(&order, filled_qty, Some(oca_snapshot), price);
            }
        }
        if self.ruin.is_none() {
            if partial && let Some(binding) = order.bindings.iter_mut().find(|b| b.entry == entry) {
                binding.reduced = true;
            }
            // 部分成交与挂单都可能继续受保护。撮合优先级由 sequence 决定。
            self.orders.push(order);
        }
    }
}

impl Default for Broker {
    fn default() -> Self {
        Self::new(StrategySettings::default())
    }
}

/// The earliest trigger wins; ties go to the older order.
fn consider(best: &mut Option<Trigger>, candidate: Trigger) {
    if best.as_ref().is_some_and(|current| {
        (current.distance, current.sequence) <= (candidate.distance, candidate.sequence)
    }) {
        return;
    }
    *best = Some(candidate);
}

fn reach(level: f64, at_or_above: bool, p0: f64, p1: f64) -> Option<(f64, f64)> {
    if at_or_above {
        if p0 >= level {
            return Some((p0, 0.0));
        }
        if p1 >= level {
            return Some((level, level - p0));
        }
    } else {
        if p0 <= level {
            return Some((p0, 0.0));
        }
        if p1 <= level {
            return Some((level, p0 - level));
        }
    }
    None
}

fn stop_hit(level: f64, buy: bool, from: f64, to: f64, prior: Option<f64>) -> Option<(f64, f64)> {
    if prior.is_some_and(|close| reach(level, buy, close, close).is_some()) {
        return Some((from, 0.0));
    }
    reach(level, buy, from, to)
}

fn entry_trigger(order: &Order, from: f64, to: f64, prior: Option<f64>, tick: PriceTick) -> Option<Trigger> {
    if let Some(stop) = order.stop.map(|price| tick.snap(price))
        && let Some(hit) = stop_hit(stop, order.is_long, from, to, prior)
    {
        let action = if order.limit.is_none() {
            TriggerAction::FillEntry(order.clone(), true)
        } else {
            TriggerAction::Activate(order.clone())
        };
        return Some(Trigger {
            action,
            price: hit.0,
            distance: hit.1,
            sequence: order.sequence,
        });
    }
    if order.stop.is_none()
        && let Some(limit) = order.limit.map(|price| tick.snap(price))
        && let Some(hit) = reach(limit, !order.is_long, from, to)
    {
        return Some(Trigger {
            action: TriggerAction::FillEntry(order.clone(), false),
            price: hit.0,
            distance: hit.1,
            sequence: order.sequence,
        });
    }
    None
}

fn exit_levels(order: &Order, trade: &OpenTrade, tick: PriceTick) -> (Option<f64>, Option<f64>) {
    let direction = if trade.is_long { 1.0 } else { -1.0 };
    let limit = order.limit.or_else(|| {
        order
            .profit_ticks
            .map(|ticks| trade.entry_price + direction * ticks * tick.size)
    });
    let stop = order.stop.or_else(|| {
        order
            .loss_ticks
            .map(|ticks| trade.entry_price - direction * ticks * tick.size)
    });
    let snap = |price| tick.snap(price);
    (stop.map(snap), limit.map(snap))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bar(open: f64, high: f64, low: f64, close: f64) -> Kline {
        Kline {
            open_time: 0,
            close_time: 0,
            open,
            high,
            low,
            close,
            volume: 0.0,
        }
    }

    fn order(kind: OrderKind, id: &str, is_long: bool, quantity: Option<f64>) -> Order {
        Order {
            kind,
            id: id.to_owned(),
            is_long,
            quantity,
            quantity_percent: None,
            limit: None,
            stop: None,
            from_entry: None,
            profit_ticks: None,
            loss_ticks: None,
            sequence: 0,
            entry_key: EntryKey::default(),
            bindings: Vec::new(),
            comment: String::new(),
            comment_profit: None,
            comment_loss: None,
            oca: None,
        }
    }

    fn settings() -> StrategySettings {
        StrategySettings {
            commission_value: 0.0,
            slippage: 0,
            ..StrategySettings::default()
        }
    }

    #[test]
    fn entry_fills_at_open_and_close_realizes_profit() {
        let mut broker = Broker::new(settings());
        broker.place(order(OrderKind::Entry, "long1", true, Some(2.0)));
        broker.process(bar(100.0, 110.0, 90.0, 105.0), 0, 0.01);
        assert_eq!(broker.position_size(), 2.0);
        assert_eq!(broker.open_trades[0].entry_price, 100.0);

        broker.place(order(OrderKind::CloseAll, "close", true, None));
        broker.process(bar(120.0, 130.0, 110.0, 125.0), 1, 0.01);
        assert!(broker.open_trades.is_empty());
        assert_eq!(broker.closed_trades.len(), 1);
        assert!((broker.closed_trades[0].profit - 40.0).abs() < 1e-9);
        assert!((broker.net_profit - 40.0).abs() < 1e-9);
    }

    fn protecting_exit(id: &str, from_entry: &str) -> Order {
        let mut exit = order(OrderKind::Exit, id, true, None);
        exit.from_entry = Some(from_entry.to_owned());
        exit.stop = Some(95.0);
        exit.limit = Some(110.0);
        exit
    }

    fn pending(broker: &Broker) -> Vec<(OrderKind, &str)> {
        broker
            .orders
            .iter()
            .map(|order| (order.kind, order.id.as_str()))
            .collect()
    }

    #[test]
    fn an_exit_placed_beside_a_pending_entry_does_not_cancel_it() {
        let mut broker = Broker::new(settings());
        broker.place(order(OrderKind::Entry, "L", true, Some(1.0)));
        broker.place(protecting_exit("X", "L"));
        assert_eq!(
            pending(&broker),
            [(OrderKind::Entry, "L"), (OrderKind::Exit, "X")]
        );
        // The entry fills at the open and the exit then protects it on the same bar.
        broker.process(bar(100.0, 112.0, 99.0, 105.0), 0, 0.01);
        assert_eq!(broker.closed_trades.len(), 1);
        assert_eq!(broker.closed_trades[0].exit_price, 110.0);
    }

    #[test]
    fn an_entry_placed_beside_a_pending_exit_or_close_does_not_cancel_them() {
        let mut broker = Broker::new(settings());
        broker.place(protecting_exit("X", "L"));
        broker.place(order(OrderKind::Close, "C", true, None));
        broker.place(order(OrderKind::Entry, "L", true, Some(1.0)));
        broker.place(order(OrderKind::Order, "O", true, Some(1.0)));
        assert_eq!(
            pending(&broker),
            [
                (OrderKind::Exit, "X"),
                (OrderKind::Close, "C"),
                (OrderKind::Entry, "L"),
                (OrderKind::Order, "O"),
            ]
        );
    }

    #[test]
    fn placing_replaces_only_the_pending_order_of_the_same_kind_and_id() {
        let mut broker = Broker::new(settings());
        broker.place(order(OrderKind::Entry, "A", true, Some(1.0)));
        broker.place(order(OrderKind::Entry, "B", true, Some(1.0)));
        broker.place(protecting_exit("X", "A"));
        broker.place(protecting_exit("Y", "B"));
        broker.place(order(OrderKind::Close, "A", true, None));
        // Same ids again: each replaces its own, keeping the others.
        broker.place(order(OrderKind::Entry, "A", true, Some(3.0)));
        broker.place(protecting_exit("X", "A"));
        broker.place(order(OrderKind::Close, "A", true, None));
        let mut kinds = pending(&broker);
        kinds.sort_by_key(|(kind, id)| (format!("{kind:?}"), id.to_owned()));
        assert_eq!(
            kinds,
            [
                (OrderKind::Close, "A"),
                (OrderKind::Entry, "A"),
                (OrderKind::Entry, "B"),
                (OrderKind::Exit, "X"),
                (OrderKind::Exit, "Y"),
            ]
        );
        let entry = broker
            .orders
            .iter()
            .find(|order| order.kind == OrderKind::Entry && order.id == "A")
            .expect("entry A");
        assert_eq!(entry.quantity, Some(3.0));
    }

    #[test]
    fn close_all_replaces_only_a_pending_close_all() {
        let mut broker = Broker::new(settings());
        broker.place(order(OrderKind::Entry, "A", true, Some(1.0)));
        broker.place(order(OrderKind::CloseAll, "x", true, None));
        broker.place(order(OrderKind::CloseAll, "y", true, None));
        assert_eq!(
            pending(&broker),
            [(OrderKind::Entry, "A"), (OrderKind::CloseAll, "y")]
        );
    }

    #[test]
    fn a_short_gains_when_price_falls() {
        let mut broker = Broker::new(settings());
        broker.place(order(OrderKind::Entry, "short1", false, Some(1.0)));
        broker.process(bar(100.0, 110.0, 90.0, 95.0), 0, 0.01);
        assert_eq!(broker.position_size(), -1.0);

        broker.place(order(OrderKind::CloseAll, "close", false, None));
        broker.process(bar(80.0, 85.0, 75.0, 78.0), 1, 0.01);
        assert!((broker.net_profit - 20.0).abs() < 1e-9); // (100 - 80) * 1
    }

    #[test]
    fn a_limit_entry_waits_for_the_price_path() {
        let mut broker = Broker::new(settings());
        let mut entry = order(OrderKind::Entry, "limit1", true, Some(1.0));
        entry.limit = Some(90.0);
        broker.place(entry);
        broker.process(bar(100.0, 110.0, 95.0, 105.0), 0, 0.01);
        assert_eq!(broker.position_size(), 0.0);
        broker.process(bar(95.0, 96.0, 88.0, 94.0), 1, 0.01);
        assert_eq!(broker.position_size(), 1.0);
        assert_eq!(broker.open_trades[0].entry_price, 90.0);
    }

    #[test]
    fn a_trades_run_up_and_drawdown_follow_the_prices_it_saw() {
        let mut broker = Broker::new(settings());
        broker.place(order(OrderKind::Entry, "L", true, Some(2.0)));
        // Opened at the open of a bar that ranged 90 to 110.
        broker.process(bar(100.0, 110.0, 90.0, 105.0), 0, 0.01);
        assert_eq!(broker.open_trades[0].excursions(), (20.0, 20.0));
        // A bar with no orders pending still widens them: this one reached 120 and 85.
        broker.process(bar(105.0, 120.0, 85.0, 118.0), 1, 0.01);
        assert_eq!(broker.open_trades[0].excursions(), (40.0, 30.0));
        // Closed at the next open (112): the bar's own range is not counted, the close price is.
        broker.place(order(OrderKind::CloseAll, "close", true, None));
        broker.process(bar(112.0, 130.0, 60.0, 125.0), 2, 0.01);
        let trade = &broker.closed_trades[0];
        assert_eq!((trade.max_runup, trade.max_drawdown), (40.0, 30.0));
        assert!((trade.profit - 24.0).abs() < 1e-9);
    }

    #[test]
    fn a_shorts_run_up_is_how_far_it_fell() {
        let mut broker = Broker::new(settings());
        broker.place(order(OrderKind::Entry, "S", false, Some(1.0)));
        broker.process(bar(100.0, 104.0, 92.0, 95.0), 0, 0.01);
        assert_eq!(broker.open_trades[0].excursions(), (8.0, 4.0));
    }

    #[test]
    fn a_partial_close_gives_each_part_its_own_size_of_the_excursions() {
        let mut broker = Broker::new(settings());
        broker.place(order(OrderKind::Entry, "L", true, Some(4.0)));
        broker.process(bar(100.0, 110.0, 90.0, 105.0), 0, 0.01);
        let mut close = order(OrderKind::Close, "L", true, Some(1.0));
        close.quantity = Some(1.0);
        broker.place(close);
        broker.process(bar(105.0, 105.0, 105.0, 105.0), 1, 0.01);
        let closed = &broker.closed_trades[0];
        assert_eq!(
            (closed.quantity, closed.max_runup, closed.max_drawdown),
            (1.0, 10.0, 10.0)
        );
        assert_eq!(broker.open_trades[0].excursions(), (30.0, 30.0));
    }

    #[test]
    fn comments_travel_from_the_orders_to_the_trade() {
        let mut broker = Broker::new(settings());
        let mut entry = order(OrderKind::Entry, "L", true, Some(1.0));
        entry.comment = "breakout".to_owned();
        broker.place(entry);
        broker.process(bar(100.0, 101.0, 99.0, 100.0), 0, 0.01);
        assert_eq!(broker.open_trades[0].entry_comment, "breakout");
        let mut exit = order(OrderKind::Exit, "X", true, None);
        exit.stop = Some(95.0);
        exit.limit = Some(110.0);
        exit.comment = "plain".to_owned();
        exit.comment_loss = Some("stopped out".to_owned());
        exit.comment_profit = Some("target hit".to_owned());
        broker.place(exit.clone());
        // Falls through the stop first.
        broker.process(bar(100.0, 100.0, 94.0, 96.0), 1, 0.01);
        let trade = &broker.closed_trades[0];
        assert_eq!(trade.entry_comment, "breakout");
        assert_eq!(trade.exit_comment, "stopped out");
        assert_eq!(trade.comments(), "Entry: breakout\nExit: stopped out");
        // The same exit meets the limit on the next trade; without a specific comment it uses `comment`.
        let mut again = order(OrderKind::Entry, "L", true, Some(1.0));
        again.comment = String::new();
        broker.place(again);
        broker.process(bar(100.0, 101.0, 99.0, 100.0), 2, 0.01);
        exit.comment_profit = None;
        broker.place(exit);
        broker.process(bar(100.0, 112.0, 99.0, 111.0), 3, 0.01);
        assert_eq!(broker.closed_trades[1].exit_comment, "plain");
        assert_eq!(broker.closed_trades[1].comments(), "Exit: plain");
        // A close order and a close-all carry their own comments.
        let mut third = order(OrderKind::Entry, "L", true, Some(1.0));
        third.comment = "again".to_owned();
        broker.place(third);
        broker.process(bar(100.0, 101.0, 99.0, 100.0), 4, 0.01);
        let mut close = order(OrderKind::Close, "L", true, None);
        close.comment = "flat".to_owned();
        broker.place(close);
        broker.process(bar(100.0, 101.0, 99.0, 100.0), 5, 0.01);
        assert_eq!(broker.closed_trades[2].exit_comment, "flat");
        assert_eq!(broker.closed_trades[2].entry_comment, "again");
    }

    const DAY_MS: i64 = 86_400_000;

    /// A bar on day `day` (from 0) that opens, and closes, at `price`.
    fn day_bar(day: i64, price: f64) -> Kline {
        Kline {
            open_time: day * DAY_MS,
            close_time: day * DAY_MS + 3_599_999,
            ..bar(price, price, price, price)
        }
    }

    /// One bar the way a strategy run does it: orders fill, the equity is recorded, the rules are checked.
    fn step(broker: &mut Broker, bar: Kline, index: usize) {
        broker.process(bar.clone(), index, 0.01);
        broker.record_equity(bar.close);
        broker.check_risk(&bar, index, 0.01);
    }

    fn oca(name: &str, kind: OcaKind) -> Option<(String, OcaKind)> {
        Some((name.to_owned(), kind))
    }

    #[test]
    fn allow_entry_in_turns_the_other_side_into_a_close() {
        let mut broker = Broker::new(settings());
        broker.risk.allowed_direction = Some(true);
        broker.place(order(OrderKind::Entry, "L", true, Some(1.0)));
        step(&mut broker, day_bar(0, 100.0), 0);
        assert_eq!(broker.position_size(), 1.0);
        // A short entry may not open a short: it only closes the long.
        broker.place(order(OrderKind::Entry, "S", false, Some(1.0)));
        step(&mut broker, day_bar(0, 110.0), 1);
        assert_eq!(broker.position_size(), 0.0);
        assert_eq!(broker.closed_trades.len(), 1);
        broker.place(order(OrderKind::Entry, "S", false, Some(1.0)));
        step(&mut broker, day_bar(0, 110.0), 2);
        assert_eq!(
            broker.position_size(),
            0.0,
            "and with nothing to close it does nothing"
        );
        // Short only is the mirror image; all lifts the rule.
        broker.risk.allowed_direction = Some(false);
        broker.place(order(OrderKind::Entry, "L", true, Some(1.0)));
        step(&mut broker, day_bar(0, 110.0), 3);
        assert_eq!(broker.position_size(), 0.0);
        broker.risk.allowed_direction = None;
        broker.place(order(OrderKind::Entry, "L", true, Some(1.0)));
        step(&mut broker, day_bar(0, 110.0), 4);
        assert_eq!(broker.position_size(), 1.0);
    }

    #[test]
    fn max_position_size_caps_what_an_entry_adds() {
        let mut broker = Broker::new(StrategySettings {
            pyramiding: 3,
            ..settings()
        });
        broker.risk.max_position_size = Some(5.0);
        broker.place(order(OrderKind::Entry, "A", true, Some(4.0)));
        step(&mut broker, day_bar(0, 100.0), 0);
        broker.place(order(OrderKind::Entry, "B", true, Some(4.0)));
        step(&mut broker, day_bar(0, 100.0), 1);
        assert_eq!(
            broker.position_size(),
            5.0,
            "the second entry is cut to what is left"
        );
        broker.place(order(OrderKind::Entry, "C", true, Some(1.0)));
        step(&mut broker, day_bar(0, 100.0), 2);
        assert_eq!(broker.position_size(), 5.0);
        assert_eq!(broker.open_trades.len(), 2, "no empty trade is opened");
    }

    #[test]
    fn an_oca_cancel_group_loses_its_other_orders_when_one_fills() {
        let mut broker = Broker::new(settings());
        let mut first = order(OrderKind::Entry, "A", true, Some(1.0));
        first.limit = Some(95.0);
        first.oca = oca("g", OcaKind::Cancel);
        let mut second = order(OrderKind::Entry, "B", false, Some(1.0));
        second.limit = Some(120.0);
        second.oca = oca("g", OcaKind::Cancel);
        let mut apart = order(OrderKind::Entry, "C", true, Some(1.0));
        apart.limit = Some(80.0);
        broker.place(first);
        broker.place(second);
        broker.place(apart);
        step(&mut broker, bar(100.0, 101.0, 94.0, 96.0), 0);
        assert_eq!(broker.open_trades.len(), 1);
        assert_eq!(broker.open_trades[0].entry_id, "A");
        let pending: Vec<&str> = broker.orders.iter().map(|o| o.id.as_str()).collect();
        assert_eq!(
            pending,
            ["C"],
            "B went with A's fill, C was never in the group"
        );
    }

    #[test]
    fn an_oca_reduce_group_shrinks_by_what_filled() {
        let mut broker = Broker::new(StrategySettings {
            pyramiding: 3,
            ..settings()
        });
        let mut first = order(OrderKind::Entry, "A", true, Some(5.0));
        first.limit = Some(95.0);
        first.oca = oca("g", OcaKind::Reduce);
        let mut second = order(OrderKind::Entry, "B", true, Some(8.0));
        second.limit = Some(90.0);
        second.oca = oca("g", OcaKind::Reduce);
        let mut third = order(OrderKind::Entry, "C", true, Some(4.0));
        third.limit = Some(85.0);
        third.oca = oca("g", OcaKind::Reduce);
        broker.place(first);
        broker.place(second);
        broker.place(third);
        step(&mut broker, bar(100.0, 101.0, 94.0, 96.0), 0);
        let left: Vec<(&str, Option<f64>)> = broker
            .orders
            .iter()
            .map(|o| (o.id.as_str(), o.quantity))
            .collect();
        // A filled 5: B has 3 left, C (4) is used up.
        assert_eq!(left, [("B", Some(3.0))]);
        step(&mut broker, bar(96.0, 97.0, 89.0, 90.0), 1);
        let held: f64 = broker.open_trades.iter().map(|t| t.quantity).sum();
        assert_eq!(held, 8.0, "5 and then the 3 B had left");
        assert!(broker.orders.is_empty());
    }

    #[test]
    fn exit_oca_group_reduces_and_cancels_sibling_exits() {
        let mut broker = Broker::new(settings());
        broker.place(order(OrderKind::Entry, "L", true, Some(10.0)));
        step(&mut broker, bar(100.0, 100.0, 100.0, 100.0), 0);

        let mut tp = order(OrderKind::Exit, "TP", false, Some(4.0));
        tp.from_entry = Some("L".to_owned());
        tp.limit = Some(105.0);
        tp.oca = oca("exits", OcaKind::Reduce);

        let mut sl_same = order(OrderKind::Exit, "SL_SAME", false, Some(4.0));
        sl_same.from_entry = Some("L".to_owned());
        sl_same.stop = Some(95.0);
        sl_same.oca = oca("exits", OcaKind::Reduce);

        let mut sl_bigger = order(OrderKind::Exit, "SL_BIG", false, Some(7.0));
        sl_bigger.from_entry = Some("L".to_owned());
        sl_bigger.stop = Some(92.0);
        sl_bigger.oca = oca("exits", OcaKind::Reduce);

        broker.place(tp);
        broker.place(sl_same);
        broker.place(sl_bigger);

        // Bar 1 reaches TP at 105: fills 4, cancels SL_SAME (4 - 4 = 0), shrinks SL_BIG (7 - 4 = 3).
        step(&mut broker, bar(100.0, 106.0, 99.0, 104.0), 1);
        assert_eq!(broker.position_size(), 6.0);
        assert_eq!(broker.closed_trades.len(), 1);
        assert!(!broker.orders.iter().any(|o| o.id == "SL_SAME"));
        let big = broker.orders.iter().find(|o| o.id == "SL_BIG").unwrap();
        assert_eq!(big.quantity, Some(3.0));

        // Bar 2 drops through 95 and 92: SL_SAME is gone, SL_BIG closes only its remaining 3.
        step(&mut broker, bar(104.0, 104.0, 90.0, 91.0), 2);
        assert_eq!(broker.position_size(), 3.0);
        assert_eq!(broker.closed_trades.len(), 2);
        assert_eq!(broker.closed_trades[1].exit_id, "SL_BIG");
        assert_eq!(broker.closed_trades[1].quantity, 3.0);
    }

    #[test]
    fn exit_oca_group_reduces_qty_percent_against_pre_fill_size() {
        let mut broker = Broker::new(settings());
        broker.place(order(OrderKind::Entry, "L", true, Some(10.0)));
        step(&mut broker, bar(100.0, 100.0, 100.0, 100.0), 0);

        let mut tp = order(OrderKind::Exit, "TP", false, None);
        tp.from_entry = Some("L".to_owned());
        tp.quantity_percent = Some(30.0);
        tp.limit = Some(105.0);
        tp.oca = oca("pct", OcaKind::Reduce);

        let mut sl = order(OrderKind::Exit, "SL", false, None);
        sl.from_entry = Some("L".to_owned());
        sl.quantity_percent = Some(50.0);
        sl.stop = Some(95.0);
        sl.oca = oca("pct", OcaKind::Reduce);

        broker.place(tp);
        broker.place(sl);

        // TP fills 30% of 10 = 3; SL's pre-fill size was 50% of 10 = 5, so 5 - 3 = 2 remain.
        step(&mut broker, bar(100.0, 106.0, 99.0, 104.0), 1);
        assert_eq!(broker.position_size(), 7.0);
        let sl_after = broker.orders.iter().find(|o| o.id == "SL").unwrap();
        assert_eq!(sl_after.quantity, Some(2.0));
        assert_eq!(sl_after.quantity_percent, None);

        step(&mut broker, bar(104.0, 104.0, 94.0, 94.0), 2);
        assert_eq!(broker.position_size(), 5.0);
        assert_eq!(broker.closed_trades.len(), 2);
        assert_eq!(broker.closed_trades[1].quantity, 2.0);
    }

    #[test]
    fn exit_oca_group_is_isolated_from_cancel_group_of_same_name() {
        let mut broker = Broker::new(StrategySettings {
            pyramiding: 2,
            ..settings()
        });
        broker.place(order(OrderKind::Entry, "L", true, Some(5.0)));
        step(&mut broker, bar(100.0, 100.0, 100.0, 100.0), 0);

        // Exit is always OcaKind::Reduce; cancel entry with the same name is a separate OCA group.
        let mut exit = order(OrderKind::Exit, "TP", false, Some(5.0));
        exit.from_entry = Some("L".to_owned());
        exit.limit = Some(110.0);
        exit.oca = oca("shared", OcaKind::Reduce);

        let mut cancel_a = order(OrderKind::Entry, "CA", true, Some(2.0));
        cancel_a.limit = Some(95.0);
        cancel_a.oca = oca("shared", OcaKind::Cancel);

        let mut reduce_b = order(OrderKind::Entry, "RB", true, Some(6.0));
        reduce_b.limit = Some(90.0);
        reduce_b.oca = oca("shared", OcaKind::Reduce);

        broker.place(exit);
        broker.place(cancel_a);
        broker.place(reduce_b);

        // CA fills at 95 (Cancel group): must NOT cancel TP or RB (Reduce group).
        step(&mut broker, bar(100.0, 100.0, 94.0, 96.0), 1);
        assert!(broker.orders.iter().any(|o| o.id == "TP"));
        assert!(broker.orders.iter().any(|o| o.id == "RB"));

        // TP fills 5 at 110 (Reduce group): shrinks RB from 6 to 1.
        step(&mut broker, bar(96.0, 111.0, 96.0, 110.0), 2);
        let rb = broker.orders.iter().find(|o| o.id == "RB").unwrap();
        assert_eq!(rb.quantity, Some(1.0));
    }

    #[test]
    fn exit_oca_group_cancels_opposite_exit_within_same_bar() {
        let mut broker = Broker::new(settings());
        broker.place(order(OrderKind::Entry, "L", true, Some(10.0)));
        step(&mut broker, bar(100.0, 100.0, 100.0, 100.0), 0);

        let mut tp = order(OrderKind::Exit, "TP", false, Some(4.0));
        tp.from_entry = Some("L".to_owned());
        tp.limit = Some(105.0);
        tp.oca = oca("same_bar", OcaKind::Reduce);

        let mut sl = order(OrderKind::Exit, "SL", false, Some(4.0));
        sl.from_entry = Some("L".to_owned());
        sl.stop = Some(95.0);
        sl.oca = oca("same_bar", OcaKind::Reduce);

        broker.place(tp);
        broker.place(sl);

        // open=102 is closer to high=106 than low=94 -> path visits high first:
        // TP fills 4 at 105 and cancels SL before price moves down to 94.
        step(&mut broker, bar(102.0, 106.0, 94.0, 100.0), 1);
        assert_eq!(broker.position_size(), 6.0);
        assert_eq!(broker.closed_trades.len(), 1);
        assert_eq!(broker.closed_trades[0].exit_id, "TP");
        assert!(!broker.orders.iter().any(|o| o.id == "SL"));
    }

    #[test]
    fn max_drawdown_stops_the_strategy_for_good() {
        let mut broker = Broker::new(settings());
        broker.risk.max_drawdown = Some(RiskLimit::Cash(50.0));
        broker.place(order(OrderKind::Entry, "L", true, Some(1.0)));
        step(&mut broker, day_bar(0, 100.0), 0);
        // A pending order that the halt cancels.
        let mut waiting = order(OrderKind::Entry, "W", true, Some(1.0));
        waiting.limit = Some(1.0);
        broker.place(waiting);
        step(&mut broker, day_bar(0, 70.0), 1);
        assert!(
            broker.open_trades.len() == 1 && broker.orders.len() == 1,
            "30 down: not yet"
        );
        step(&mut broker, day_bar(0, 40.0), 2);
        assert!(broker.open_trades.is_empty(), "60 down closes the position");
        assert!(broker.orders.is_empty(), "and cancels what was waiting");
        assert_eq!(broker.closed_trades.len(), 1);
        broker.place(order(OrderKind::Entry, "again", true, Some(1.0)));
        assert!(broker.orders.is_empty(), "nothing can be placed any more");
        // Not even on a later day.
        step(&mut broker, day_bar(5, 40.0), 3);
        broker.place(order(OrderKind::Entry, "later", true, Some(1.0)));
        assert!(broker.orders.is_empty());
    }

    #[test]
    fn max_drawdown_as_a_percentage_of_the_peak_equity() {
        let mut broker = Broker::new(StrategySettings {
            initial_capital: 1000.0,
            ..settings()
        });
        broker.risk.max_drawdown = Some(RiskLimit::PercentOfEquity(10.0));
        broker.place(order(OrderKind::Entry, "L", true, Some(10.0)));
        step(&mut broker, day_bar(0, 100.0), 0);
        step(&mut broker, day_bar(0, 110.0), 1); // equity 1100: the peak
        step(&mut broker, day_bar(0, 101.0), 2); // 1010: 90 down, 8.2 %
        assert_eq!(broker.open_trades.len(), 1);
        step(&mut broker, day_bar(0, 99.0), 3); // 990: 110 down, 10 % of 1100
        assert!(broker.open_trades.is_empty());
    }

    #[test]
    fn max_intraday_loss_is_measured_from_the_days_best_equity_and_a_new_day_lifts_it() {
        let mut broker = Broker::new(settings());
        broker.risk.max_intraday_loss = Some(RiskLimit::Cash(20.0));
        broker.place(order(OrderKind::Entry, "L", true, Some(1.0)));
        step(&mut broker, day_bar(0, 100.0), 0);
        step(&mut broker, day_bar(0, 110.0), 1);
        step(&mut broker, day_bar(0, 95.0), 2);
        assert_eq!(broker.open_trades.len(), 1, "15 off the best, not yet");
        step(&mut broker, day_bar(0, 89.0), 3);
        assert!(broker.open_trades.is_empty(), "21 off the best: stopped");
        broker.place(order(OrderKind::Entry, "L2", true, Some(1.0)));
        assert!(broker.orders.is_empty(), "no new orders today");
        // The next day lifts the stop.
        step(&mut broker, day_bar(1, 89.0), 4);
        broker.place(order(OrderKind::Entry, "L3", true, Some(1.0)));
        assert_eq!(broker.orders.len(), 1);
    }

    #[test]
    fn max_intraday_filled_orders_counts_each_filled_order_once() {
        let mut broker = Broker::new(settings());
        broker.risk.max_intraday_filled_orders = Some(2);
        broker.place(order(OrderKind::Entry, "L", true, Some(1.0)));
        step(&mut broker, day_bar(0, 100.0), 0); // one filled order
        broker.place(order(OrderKind::CloseAll, "close", true, None));
        step(&mut broker, day_bar(0, 100.0), 1); // two: the limit
        broker.place(order(OrderKind::Entry, "L2", true, Some(1.0)));
        assert!(broker.orders.is_empty(), "stopped for the day");
        step(&mut broker, day_bar(1, 100.0), 2);
        broker.place(order(OrderKind::Entry, "L3", true, Some(1.0)));
        assert_eq!(broker.orders.len(), 1, "a new day, a new count");
    }

    #[test]
    fn max_cons_loss_days_stops_the_strategy_after_that_many_losing_days() {
        let mut broker = Broker::new(settings());
        broker.risk.max_consecutive_loss_days = Some(2);
        broker.place(order(OrderKind::Entry, "L", true, Some(1.0)));
        step(&mut broker, day_bar(0, 100.0), 0);
        step(&mut broker, day_bar(0, 98.0), 1);
        step(&mut broker, day_bar(1, 98.0), 2);
        step(&mut broker, day_bar(1, 96.0), 3);
        // Day 0 lost 2 and day 1 is losing 2 more: that is the second losing day.
        assert!(broker.open_trades.is_empty());
        broker.place(order(OrderKind::Entry, "again", true, Some(1.0)));
        assert!(broker.orders.is_empty());
    }

    #[test]
    fn a_winning_day_breaks_the_run_of_losing_days() {
        let mut broker = Broker::new(settings());
        broker.risk.max_consecutive_loss_days = Some(2);
        broker.place(order(OrderKind::Entry, "L", true, Some(1.0)));
        step(&mut broker, day_bar(0, 100.0), 0);
        step(&mut broker, day_bar(0, 98.0), 1); // day 0 loses
        step(&mut broker, day_bar(1, 98.0), 2);
        step(&mut broker, day_bar(1, 101.0), 3); // day 1 wins
        step(&mut broker, day_bar(2, 101.0), 4);
        step(&mut broker, day_bar(2, 100.0), 5); // day 2 loses: one day in a row
        assert_eq!(broker.open_trades.len(), 1);
    }

    #[test]
    fn the_default_entry_quantity_is_the_strategys_for_a_price() {
        let broker = Broker::new(StrategySettings {
            quantity_type: crate::pine::strategy::QuantityType::Cash,
            quantity_value: 1000.0,
            ..settings()
        });
        assert_eq!(broker.default_quantity(50.0), 20.0);
        assert_eq!(broker.default_quantity(0.0), 0.0);
    }
}
