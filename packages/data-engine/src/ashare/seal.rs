// SPDX-License-Identifier: AGPL-3.0-only
//! 封板盘口：用五档判一只票在涨跌停价上是真封还是假封、封单量与额，比前后两次快照认出首封、骤减、开板、回封，记当天的走势。
//! 口径照 tick-stock-panel `backend/app/services/depth_service.py` 的 `_seal_locked` 与 `api/screener.py` 的 `sealed_status`（MIT），
//! 比它严的几处写在 docs/user/ashare-metrics.md「封板盘口」。

use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Up,
    Down,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Real,
    Fake,
    Pending,
    None,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason {
    NoDepth,
    Historical,
    NotFetched,
    Suspended,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Level {
    pub price: f64,
    pub qty: f64,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Book {
    pub bids: Vec<Level>,
    pub asks: Vec<Level>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Input {
    pub last: Option<f64>,
    /// 涨停价、跌停价；不设涨跌幅的品种是 None。
    pub limit: Option<(f64, f64)>,
    pub tick: f64,
    pub book: Option<Book>,
    pub pending: Option<Reason>,
    pub side: Option<Side>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Verdict {
    pub status: Status,
    pub side: Option<Side>,
    pub reason: Option<Reason>,
    pub price: Option<f64>,
    pub against: Option<f64>,
    pub qty: Option<f64>,
    pub amount: Option<f64>,
}

impl Verdict {
    fn none() -> Self {
        Self {
            status: Status::None,
            side: None,
            reason: None,
            price: None,
            against: None,
            qty: None,
            amount: None,
        }
    }

    pub fn pending(side: Option<Side>, reason: Reason) -> Self {
        Self {
            status: Status::Pending,
            side,
            reason: Some(reason),
            ..Self::none()
        }
    }
}

fn near(a: f64, b: f64, tick: f64) -> bool {
    (a - b).abs() < tick / 2.0
}

fn yuan(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

pub fn verdict(input: &Input) -> Verdict {
    let hint = input.side;
    if let Some(reason) = input.pending {
        return Verdict::pending(hint, reason);
    }
    let Some((up, down)) = input.limit else {
        return Verdict::none();
    };
    let Some(last) = input.last else {
        return Verdict::pending(hint, Reason::NotFetched);
    };
    let tick = input.tick;
    let side = if near(last, up, tick) {
        Side::Up
    } else if near(last, down, tick) {
        Side::Down
    } else {
        return Verdict::none();
    };
    let Some(book) = &input.book else {
        return Verdict::pending(Some(side), Reason::NotFetched);
    };
    let price = if side == Side::Up { up } else { down };
    let half = tick / 2.0;
    let (opposite, own) = match side {
        Side::Up => (&book.asks, &book.bids),
        Side::Down => (&book.bids, &book.asks),
    };
    // 对面在板价或更优价位上还有量就是没封死（TSP 只看卖一）。
    let against: f64 = opposite
        .iter()
        .filter(|l| {
            l.qty > 0.0
                && if side == Side::Up {
                    l.price <= price + half
                } else {
                    l.price >= price - half
                }
        })
        .fold(0.0, |sum, l| sum + l.qty);
    let qty: f64 = own
        .iter()
        .filter(|l| l.qty > 0.0 && near(l.price, price, tick))
        .fold(0.0, |sum, l| sum + l.qty);
    let status = if against > 0.0 || qty == 0.0 {
        Status::Fake
    } else {
        Status::Real
    };
    Verdict {
        status,
        side: Some(side),
        reason: None,
        price: Some(price),
        against: Some(against),
        qty: Some(qty),
        amount: Some(yuan(qty * price)),
    }
}

/// 封单骤减的线：相邻两次都封死、封单额降到上一次的这个比例以下。待定（#2769），0.5 是起始值。
pub const DROP_RATIO: f64 = 0.5;
/// 一只票最多带最近几件事；总数另记。
pub const EVENTS_KEPT: usize = 30;
const MINUTE: i64 = 60_000;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point {
    pub time: i64,
    pub status: Status,
    pub side: Option<Side>,
    pub amount: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EventKind {
    Seal,
    Drop,
    Open,
    Reseal,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Event {
    pub time: i64,
    pub kind: EventKind,
    pub side: Side,
    pub amount: Option<f64>,
    pub before: Option<f64>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Track {
    pub last: Option<Point>,
    pub sealed: bool,
}

/// 收一次快照、比前一次。待定的快照不改状态、不出事：取不到盘口不等于开板。
pub fn change(track: Track, next: Point, drop_ratio: f64) -> (Track, Option<Event>) {
    if next.status == Status::Pending {
        return (track, None);
    }
    let prev = track.last;
    let next_track = Track {
        last: Some(next),
        sealed: track.sealed || next.status == Status::Real,
    };
    let was_real = prev.is_some_and(|p| p.status == Status::Real);
    let event = |kind, side, amount, before| {
        Some(Event {
            time: next.time,
            kind,
            side,
            amount,
            before,
        })
    };
    if let (Status::Real, Some(side)) = (next.status, next.side) {
        if !track.sealed {
            return (next_track, event(EventKind::Seal, side, next.amount, None));
        }
        if !was_real {
            return (next_track, event(EventKind::Reseal, side, next.amount, None));
        }
        let prev = prev.expect("was_real");
        if let (Some(before), Some(now)) = (prev.amount, next.amount)
            && prev.side == Some(side)
            && now < before * drop_ratio
        {
            return (next_track, event(EventKind::Drop, side, Some(now), Some(before)));
        }
        return (next_track, None);
    }
    if was_real
        && let Some(p) = prev
        && let Some(side) = p.side
    {
        return (next_track, event(EventKind::Open, side, None, p.amount));
    }
    (next_track, None)
}

/// 一只票当天的记录：最后一次结论与取到盘口的时刻、比较用的状态、最近的事、封单额的分钟走势（没封死记 0，待定跳过）。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct History {
    pub verdict: Option<Verdict>,
    pub at: Option<i64>,
    pub track: Track,
    pub events: Vec<Event>,
    pub event_count: u32,
    pub trail: Vec<(i64, f64)>,
}

impl History {
    pub fn record(&mut self, time: i64, verdict: Verdict, drop_ratio: f64) {
        let point = Point {
            time,
            status: verdict.status,
            side: verdict.side,
            amount: matches!(verdict.status, Status::Real | Status::Fake)
                .then_some(verdict.amount)
                .flatten(),
        };
        let (track, event) = change(self.track, point, drop_ratio);
        self.track = track;
        if let Some(event) = event {
            self.events.push(event);
            if self.events.len() > EVENTS_KEPT {
                self.events.remove(0);
            }
            self.event_count += 1;
        }
        if verdict.status != Status::Pending {
            let minute = time.div_euclid(MINUTE) * MINUTE;
            let amount = if verdict.status == Status::Real {
                verdict.amount.unwrap_or(0.0)
            } else {
                0.0
            };
            match self.trail.last_mut() {
                Some(last) if last.0 == minute => last.1 = amount,
                _ => self.trail.push((minute, amount)),
            }
        }
        // 「还没取到」不是一次快照：取到盘口的时刻不动（服务拿它认重复与倒序的快照）。
        if verdict.status != Status::Pending || verdict.reason != Some(Reason::NotFetched) {
            self.at = Some(time);
        }
        self.verdict = Some(verdict);
    }
}

/// 当天每只票的记录，按代码存。换日由调用方清。
#[derive(Debug, Default)]
pub struct Tracker {
    pub histories: HashMap<String, History>,
    pub drop_ratio: Option<f64>,
}

impl Tracker {
    /// 判一次、记下来；快照时刻不晚于上一次取到盘口的时刻（重复或倒序）时不记，返回 false。
    pub fn observe(&mut self, symbol: &str, time: i64, input: &Input) -> bool {
        let ratio = self.drop_ratio.unwrap_or(DROP_RATIO);
        let history = self.histories.entry(symbol.to_string()).or_default();
        if history.at.is_some_and(|at| time <= at) {
            return false;
        }
        history.record(time, verdict(input), ratio);
        true
    }

    /// 这一轮上游没给这只票：记成待定，不动比较用的状态。
    pub fn missing(&mut self, symbol: &str, time: i64, side: Option<Side>) {
        let ratio = self.drop_ratio.unwrap_or(DROP_RATIO);
        self.histories.entry(symbol.to_string()).or_default().record(
            time,
            Verdict::pending(side, Reason::NotFetched),
            ratio,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn level(price: f64, qty: f64) -> Level {
        Level { price, qty }
    }

    fn up_input(bids: Vec<Level>, asks: Vec<Level>) -> Input {
        Input {
            last: Some(11.0),
            limit: Some((11.0, 9.0)),
            tick: 0.01,
            book: Some(Book { bids, asks }),
            pending: None,
            side: Some(Side::Up),
        }
    }

    #[test]
    fn real_when_asks_clear_and_own_side_at_limit() {
        let v = verdict(&up_input(
            vec![level(11.0, 1_234_500.0), level(10.99, 20_000.0)],
            vec![level(0.0, 0.0)],
        ));
        assert_eq!(v.status, Status::Real);
        assert_eq!(v.qty, Some(1_234_500.0));
        assert_eq!(v.amount, Some(13_579_500.0));
    }

    #[test]
    fn fake_when_ask_at_limit_or_no_bid_at_limit() {
        let v = verdict(&up_input(vec![level(11.0, 800_000.0)], vec![level(11.0, 3_000.0)]));
        assert_eq!((v.status, v.against), (Status::Fake, Some(3_000.0)));
        let v = verdict(&up_input(vec![level(10.99, 800_000.0)], vec![]));
        assert_eq!((v.status, v.qty), (Status::Fake, Some(0.0)));
    }

    #[test]
    fn down_side_is_symmetric_and_off_limit_is_none() {
        let mut input = up_input(vec![], vec![level(9.0, 50_000.0)]);
        input.last = Some(9.0);
        let v = verdict(&input);
        assert_eq!(
            (v.status, v.side, v.amount),
            (Status::Real, Some(Side::Down), Some(450_000.0))
        );
        input.last = Some(10.5);
        assert_eq!(verdict(&input).status, Status::None);
        input.limit = None;
        assert_eq!(verdict(&input).status, Status::None);
    }

    #[test]
    fn pending_reasons() {
        let mut input = up_input(vec![], vec![]);
        input.book = None;
        assert_eq!(verdict(&input).reason, Some(Reason::NotFetched));
        input.pending = Some(Reason::Suspended);
        assert_eq!(verdict(&input).reason, Some(Reason::Suspended));
    }

    fn point(time: i64, status: Status, amount: Option<f64>) -> Point {
        Point {
            time,
            status,
            side: Some(Side::Up),
            amount,
        }
    }

    #[test]
    fn seal_drop_open_reseal_and_pending_is_skipped() {
        let mut track = Track::default();
        let mut kinds = vec![];
        for p in [
            point(0, Status::Real, Some(100.0)),
            point(1, Status::Real, Some(60.0)),
            point(2, Status::Pending, None),
            point(3, Status::Real, Some(29.0)),
            point(4, Status::Fake, Some(0.0)),
            point(5, Status::Real, Some(5.0)),
        ] {
            let (next, event) = change(track, p, DROP_RATIO);
            track = next;
            if let Some(e) = event {
                kinds.push((e.time, e.kind));
            }
        }
        assert_eq!(
            kinds,
            vec![
                (0, EventKind::Seal),
                (3, EventKind::Drop),
                (4, EventKind::Open),
                (5, EventKind::Reseal)
            ]
        );
    }

    #[test]
    fn history_trail_keeps_last_per_minute_and_caps_events() {
        let real = |amount| Verdict {
            status: Status::Real,
            side: Some(Side::Up),
            reason: None,
            price: Some(10.0),
            against: Some(0.0),
            qty: Some(amount / 10.0),
            amount: Some(amount),
        };
        let fake = Verdict {
            status: Status::Fake,
            amount: Some(0.0),
            against: Some(500.0),
            ..real(0.0)
        };
        let mut h = History::default();
        h.record(0, real(100.0), DROP_RATIO);
        h.record(30_000, real(90.0), DROP_RATIO);
        h.record(60_000, Verdict::pending(Some(Side::Up), Reason::NotFetched), DROP_RATIO);
        h.record(120_000, fake, DROP_RATIO);
        h.record(130_000, real(40.0), DROP_RATIO);
        assert_eq!(h.trail, vec![(0, 90.0), (120_000, 40.0)]);
        assert_eq!(h.at, Some(130_000));
        let mut h = History::default();
        for i in 0..40 {
            h.record(i * 10_000, if i % 2 == 1 { fake } else { real(100.0) }, DROP_RATIO);
        }
        assert_eq!((h.events.len(), h.event_count), (EVENTS_KEPT, 40));
    }

    #[test]
    fn tracker_skips_repeated_snapshots() {
        let mut t = Tracker::default();
        let input = up_input(vec![level(11.0, 100.0)], vec![]);
        assert!(t.observe("a", 10, &input));
        assert!(!t.observe("a", 10, &input));
        t.missing("a", 20, Some(Side::Up));
        assert_eq!(t.histories["a"].at, Some(10));
        assert!(t.observe("a", 15, &input));
    }
}
