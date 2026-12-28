// SPDX-License-Identifier: AGPL-3.0-only
//! Columnar `napi-rs` Node bindings for `ReplayMatchingEngine`.

use napi::bindgen_prelude::Float64Array;
use napi_derive::napi;

use crate::engine::{
    MatchEvent, OrderKind, PrintTick, ReplayMatchingEngine, ReplayOrder, Side, TimeInForce, WatchMode,
};
use crate::fixed::Fixed;

#[napi(object)]
pub struct NativeOrderInput {
    pub id: String,
    pub side: String,
    pub kind: String,
    pub qty: String,
    pub price: Option<String>,
    pub stop_price: Option<String>,
    pub tif: Option<String>,
    pub oco_group_id: Option<String>,
    pub close_on_trigger: Option<bool>,
    pub watch_mode: Option<String>,
    pub placed_at_ms: f64,
}

#[napi(object)]
pub struct NativeMatchEvent {
    pub kind: String,
    pub order_id: String,
    pub price: Option<String>,
    pub qty: Option<String>,
    pub commission: Option<String>,
    pub reason: Option<String>,
    pub time_ms: f64,
}

#[napi]
pub struct NativeReplayEngine {
    inner: ReplayMatchingEngine,
}

#[napi]
impl NativeReplayEngine {
    #[napi(constructor)]
    pub fn new(commission_rate: String, commission_per_unit: String) -> napi::Result<Self> {
        let rate = Fixed::parse(&commission_rate)
            .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e.to_string()))?;
        let per_unit = Fixed::parse(&commission_per_unit)
            .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e.to_string()))?;
        Ok(Self {
            inner: ReplayMatchingEngine::new(rate, per_unit),
        })
    }

    #[napi]
    pub fn submit(&mut self, input: NativeOrderInput) -> napi::Result<()> {
        let side = match input.side.as_str() {
            "buy" => Side::Buy,
            "sell" => Side::Sell,
            other => return Err(napi::Error::new(napi::Status::InvalidArg, format!("invalid side: {other}"))),
        };
        let kind = match input.kind.as_str() {
            "market" => OrderKind::Market,
            "limit" => OrderKind::Limit,
            "stop" => OrderKind::Stop,
            "stop_limit" => OrderKind::StopLimit,
            other => return Err(napi::Error::new(napi::Status::InvalidArg, format!("invalid kind: {other}"))),
        };
        let tif = match input.tif.as_deref().unwrap_or("GTC") {
            "GTC" => TimeInForce::Gtc,
            "DAY" => TimeInForce::Day,
            "IOC" => TimeInForce::Ioc,
            "FOK" => TimeInForce::Fok,
            "post_only" => TimeInForce::PostOnly,
            other => return Err(napi::Error::new(napi::Status::InvalidArg, format!("invalid tif: {other}"))),
        };
        let watch_mode = match input.watch_mode.as_deref().unwrap_or("last") {
            "last" => WatchMode::Last,
            "mark" => WatchMode::Mark,
            "bid_ask" => WatchMode::BidAsk,
            other => return Err(napi::Error::new(napi::Status::InvalidArg, format!("invalid watch_mode: {other}"))),
        };
        let qty = Fixed::parse(&input.qty)
            .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e.to_string()))?;
        let price = input
            .price
            .as_deref()
            .map(Fixed::parse)
            .transpose()
            .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e.to_string()))?;
        let stop_price = input
            .stop_price
            .as_deref()
            .map(Fixed::parse)
            .transpose()
            .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e.to_string()))?;

        self.inner.submit(ReplayOrder {
            id: input.id,
            side,
            kind,
            qty,
            price,
            stop_price,
            tif,
            oco_group_id: input.oco_group_id,
            close_on_trigger: input.close_on_trigger.unwrap_or(false),
            watch_mode,
            placed_at_ms: input.placed_at_ms as i64,
            triggered: false,
        });
        Ok(())
    }

    /// Processes packed columnar trade prints (`times`, `prices`, `qtys` of identical length).
    #[napi]
    pub fn on_prints_columnar(
        &mut self,
        times: Float64Array,
        prices: Float64Array,
        qtys: Float64Array,
    ) -> napi::Result<Vec<NativeMatchEvent>> {
        let len = times.len();
        if prices.len() != len || qtys.len() != len {
            return Err(napi::Error::new(
                napi::Status::InvalidArg,
                "times, prices, and qtys arrays must have identical length",
            ));
        }
        let mut ticks = Vec::with_capacity(len);
        for i in 0..len {
            ticks.push(PrintTick {
                time_ms: times[i] as i64,
                price: Fixed::from_f64(prices[i])
                    .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e.to_string()))?,
                qty: Fixed::from_f64(qtys[i])
                    .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e.to_string()))?,
                mark: None,
            });
        }
        let raw = self
            .inner
            .on_prints_batch(&ticks)
            .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))?;
        Ok(raw
            .into_iter()
            .map(|ev| match ev {
                MatchEvent::Fill { order_id, price, qty, commission, time_ms } => NativeMatchEvent {
                    kind: "fill".to_owned(),
                    order_id,
                    price: Some(price.to_decimal_string()),
                    qty: Some(qty.to_decimal_string()),
                    commission: Some(commission.to_decimal_string()),
                    reason: None,
                    time_ms: time_ms as f64,
                },
                MatchEvent::Expire { order_id, reason, time_ms } => NativeMatchEvent {
                    kind: "expire".to_owned(),
                    order_id,
                    price: None,
                    qty: None,
                    commission: None,
                    reason: Some(reason.to_owned()),
                    time_ms: time_ms as f64,
                },
                MatchEvent::Cancel { order_id, reason, time_ms } => NativeMatchEvent {
                    kind: "cancel".to_owned(),
                    order_id,
                    price: None,
                    qty: None,
                    commission: None,
                    reason: Some(reason.to_owned()),
                    time_ms: time_ms as f64,
                },
            })
            .collect())
    }
}
