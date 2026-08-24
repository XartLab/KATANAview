use crate::{
    DataError, DataStatus, DataTransport, HttpRequest, OrderBookLevel, QuoteState, QuoteUniverse,
    TradeSide, TradeTick, finite, required, response_json,
};
use encoding_rs::GBK;
use serde_json::{Value, json};

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct QuoteEnvelope {
    pub quotes: Vec<QuoteState>,
    #[serde(rename = "marketOpen")]
    pub market_open: bool,
    #[serde(rename = "fetchedAt")]
    pub fetched_at_ms: i64,
    pub source: String,
    pub status: DataStatus,
}
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct MarketEnvelope {
    pub quotes: Vec<QuoteState>,
    pub count: usize,
    #[serde(rename = "fetchedAt")]
    pub fetched_at_ms: i64,
    pub source: String,
    pub status: DataStatus,
}
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct TradeEnvelope {
    pub ticks: Vec<TradeTick>,
    pub symbol: String,
    pub source: String,
    pub status: DataStatus,
}

pub fn decode_sina_gbk(bytes: &[u8]) -> String {
    let (decoded, _, had_errors) = GBK.decode(bytes);
    if !had_errors {
        decoded.into_owned()
    } else {
        String::from_utf8_lossy(bytes).into_owned()
    }
}
fn text(v: Option<&Value>, field: &str) -> Result<String, DataError> {
    let s = v
        .and_then(Value::as_str)
        .ok_or_else(|| DataError::InvalidRecord(format!("missing {field}")))?;
    required(s, field)?;
    Ok(s.to_owned())
}
fn num(v: Option<&Value>, field: &str) -> Result<f64, DataError> {
    let n = v
        .and_then(|x| {
            x.as_f64()
                .or_else(|| x.as_str().and_then(|s| s.parse().ok()))
        })
        .ok_or_else(|| DataError::InvalidRecord(format!("missing {field}")))?;
    finite(n, field)
}
fn market_for_symbol(symbol: &str) -> String {
    if symbol.ends_with(".SS") {
        "SSE"
    } else if symbol.ends_with(".SZ") {
        "SZSE"
    } else if symbol.ends_with(".BJ") {
        "BSE"
    } else if symbol.ends_with(".HK") {
        "HKEX"
    } else {
        ""
    }
    .into()
}
fn universe(symbol: &str) -> Option<QuoteUniverse> {
    if symbol.ends_with(".SS") || symbol.ends_with(".SZ") || symbol.ends_with(".BJ") {
        Some(QuoteUniverse::Cn)
    } else if symbol.ends_with(".HK") {
        Some(QuoteUniverse::Hk)
    } else {
        None
    }
}
fn iso_from_epoch_ms(v: Option<&Value>) -> Option<String> {
    let n = v.and_then(|x| x.as_i64().or_else(|| x.as_f64().map(|n| n as i64)))?;
    chrono_like_iso(n)
}
fn chrono_like_iso(ms: i64) -> Option<String> {
    if ms < 0 {
        return None;
    }
    let days = ms / 86_400_000;
    let rem = ms % 86_400_000;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = mp + if mp < 10 { 3 } else { -9 };
    let year = y + if month <= 2 { 1 } else { 0 };
    let hour = rem / 3_600_000;
    let minute = (rem % 3_600_000) / 60_000;
    let second = (rem % 60_000) / 1_000;
    let millis = rem % 1_000;
    Some(format!(
        "{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z"
    ))
}
fn level_list(v: Option<&Value>) -> Result<Option<Vec<OrderBookLevel>>, DataError> {
    let Some(array) = v.and_then(Value::as_array) else {
        return Ok(None);
    };
    let mut out = Vec::with_capacity(array.len());
    for item in array {
        let price = num(item.get("price"), "level.price")?;
        let quantity = num(
            item.get("volume")
                .or_else(|| item.get("quantity"))
                .or_else(|| item.get("lots")),
            "level.quantity",
        )?;
        if price > 0.0 {
            out.push(OrderBookLevel { price, quantity });
        }
    }
    Ok(Some(out))
}
fn parse_quote(value: &Value, status: &DataStatus) -> Result<QuoteState, DataError> {
    let raw_symbol = text(value.get("symbol").or_else(|| value.get("code")), "symbol")?;
    let symbol = if value.get("symbol").is_none() {
        let suffix = match value.get("market").and_then(Value::as_str) {
            Some("sh") => ".SS",
            Some("sz") => ".SZ",
            Some("bj") => ".BJ",
            _ => "",
        };
        format!("{raw_symbol}{suffix}")
    } else {
        raw_symbol
    };
    let name = value
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let price = num(value.get("price"), "price")?;
    let prev_close = num(
        value.get("prevClose").or_else(|| value.get("prev_close")),
        "prevClose",
    )?;
    if price <= 0.0 || prev_close < 0.0 {
        return Err(DataError::InvalidRecord(format!(
            "invalid price for {symbol}"
        )));
    }
    let market = value
        .get("market")
        .and_then(Value::as_str)
        .map(|m| {
            match m {
                "sh" => "SSE",
                "sz" => "SZSE",
                "bj" => "BSE",
                other => other,
            }
            .to_owned()
        })
        .unwrap_or_else(|| market_for_symbol(&symbol));
    let mut q = QuoteState {
        symbol: symbol.clone(),
        name,
        market,
        price,
        prev_close,
        open: num(value.get("open"), "open")?,
        high: num(value.get("high"), "high")?,
        low: num(value.get("low"), "low")?,
        volume: num(value.get("volume"), "volume")?,
        universe: universe(&symbol),
        amount: value
            .get("amount")
            .map(|_| num(value.get("amount"), "amount"))
            .transpose()?,
        bids: level_list(value.get("bids"))?,
        asks: level_list(value.get("asks"))?,
        timestamp_iso: None,
        wall_clock_ts: None,
        timestamp_ms: None,
        status: status.clone(),
    };
    if let Some(ts) = value.get("ts") {
        if let Some(s) = ts.as_str() {
            q.wall_clock_ts = Some(s.to_owned());
        } else {
            q.timestamp_ms = ts.as_i64().or_else(|| ts.as_f64().map(|n| n as i64));
            q.timestamp_iso = iso_from_epoch_ms(Some(ts));
        }
    }
    Ok(q)
}

pub fn parse_aquote_json(body: &Value) -> Result<QuoteEnvelope, DataError> {
    let fetched_at_ms = body
        .get("fetchedAt")
        .and_then(Value::as_i64)
        .ok_or_else(|| DataError::Parse("aquote fetchedAt must be epoch milliseconds".into()))?;
    let source = text(body.get("source"), "source")?;
    let mut status = DataStatus::live(source.clone(), fetched_at_ms, 15_000);
    if source == "fixture" {
        status = DataStatus::fixture(source.clone());
    }
    let values = body
        .get("quotes")
        .and_then(Value::as_array)
        .ok_or_else(|| DataError::Parse("aquote quotes must be an array".into()))?;
    let mut quotes = Vec::with_capacity(values.len());
    let mut invalid = 0_u64;
    for value in values {
        match parse_quote(value, &status) {
            Ok(q) => quotes.push(q),
            Err(_) => invalid += 1,
        }
    }
    if invalid > 0 && status.mode == crate::DataMode::Live {
        status.mode = crate::DataMode::Partial;
        status.error = Some(format!("ignored {invalid} malformed quote record(s)"));
    }
    if quotes.is_empty() && status.mode == crate::DataMode::Live {
        status.mode = crate::DataMode::Partial;
        status.error = Some("source returned no valid quotes".into());
    }
    for quote in &mut quotes {
        quote.status = status.clone();
    }
    Ok(QuoteEnvelope {
        quotes,
        market_open: body
            .get("marketOpen")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        fetched_at_ms,
        source,
        status,
    })
}
/// Decode and parse the exact Sina text response, retaining its wall-clock `ts` field.
pub fn parse_sina_quotes(bytes: &[u8], fetched_at_ms: i64) -> Result<QuoteEnvelope, DataError> {
    let text = decode_sina_gbk(bytes);
    let mut body_quotes = Vec::new();
    for line in text.lines() {
        if let Some(value) = sina_line_to_value(line) {
            body_quotes.push(value);
        }
    }
    let body = serde_json::json!({"quotes": body_quotes, "marketOpen": false, "fetchedAt": fetched_at_ms, "source": "sina"});
    parse_aquote_json(&body)
}

pub fn parse_amarket_json(body: &Value) -> Result<MarketEnvelope, DataError> {
    let fetched_at_ms = body
        .get("fetchedAt")
        .and_then(Value::as_i64)
        .ok_or_else(|| DataError::Parse("amarket fetchedAt must be epoch milliseconds".into()))?;
    let source = text(body.get("source"), "source")?;
    let mut status = DataStatus::live(source.clone(), fetched_at_ms, 2_000);
    let values = body
        .get("quotes")
        .and_then(Value::as_array)
        .ok_or_else(|| DataError::Parse("amarket quotes must be an array".into()))?;
    let mut quotes = Vec::with_capacity(values.len());
    let mut invalid = 0_u64;
    for value in values {
        match parse_quote(value, &status) {
            Ok(q) if q.price > 0.0 => quotes.push(q),
            _ => invalid += 1,
        }
    }
    if invalid > 0 || quotes.is_empty() {
        status.mode = crate::DataMode::Partial;
        status.error = Some(if invalid > 0 {
            format!("ignored {invalid} malformed market quote record(s)")
        } else {
            "source returned no market quotes".into()
        });
    }
    for quote in &mut quotes {
        quote.status = status.clone();
    }
    let count = body
        .get("count")
        .and_then(Value::as_u64)
        .unwrap_or(quotes.len() as u64) as usize;
    Ok(MarketEnvelope {
        quotes,
        count,
        fetched_at_ms,
        source,
        status,
    })
}

fn tick(value: &Value, symbol: &str, status: &DataStatus) -> Result<TradeTick, DataError> {
    let (time, price, quantity, direction) = if let Some(a) = value.as_array() {
        (
            a.first()
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            num(a.get(1), "tick.price")?,
            num(a.get(2), "tick.volume")?,
            a.get(3).and_then(|v| v.as_i64()).unwrap_or(0),
        )
    } else {
        (
            text(value.get("time"), "tick.time")?,
            num(value.get("price"), "tick.price")?,
            num(
                value.get("volume").or_else(|| value.get("quantity")),
                "tick.volume",
            )?,
            value.get("direction").and_then(Value::as_i64).unwrap_or(0),
        )
    };
    required(&time, "tick.time")?;
    if price <= 0.0 || quantity < 0.0 {
        return Err(DataError::InvalidRecord("invalid tick values".into()));
    }
    Ok(TradeTick {
        symbol: symbol.to_owned(),
        time,
        price,
        quantity,
        timestamp_ms: 0,
        side: if direction > 0 {
            TradeSide::Buy
        } else if direction < 0 {
            TradeSide::Sell
        } else {
            TradeSide::Unknown
        },
        status: status.clone(),
    })
}
pub fn parse_atrade_json(body: &Value) -> Result<TradeEnvelope, DataError> {
    let symbol = text(body.get("symbol"), "symbol")?;
    let source = body
        .get("source")
        .and_then(Value::as_str)
        .unwrap_or("tdx")
        .to_owned();
    let mut status = DataStatus::live(source.clone(), 0, 15_000);
    let values = body
        .get("ticks")
        .and_then(Value::as_array)
        .ok_or_else(|| DataError::Parse("atrade ticks must be an array".into()))?;
    let mut ticks = Vec::with_capacity(values.len());
    let mut invalid = 0_u64;
    for value in values {
        match tick(value, &symbol, &status) {
            Ok(t) => ticks.push(t),
            Err(_) => invalid += 1,
        }
    }
    if invalid > 0 || ticks.is_empty() {
        status.mode = crate::DataMode::Partial;
        status.error = Some(if invalid > 0 {
            format!("ignored {invalid} malformed trade tick(s)")
        } else {
            "source returned no trade ticks".into()
        });
    }
    for tick in &mut ticks {
        tick.status = status.clone();
    }
    Ok(TradeEnvelope {
        ticks,
        symbol,
        source,
        status,
    })
}
pub struct MarketApiClient<T> {
    pub transport: T,
    pub quote_timeout_ms: u64,
    pub trade_timeout_ms: u64,
    pub market_timeout_ms: u64,
}
impl<T: DataTransport> MarketApiClient<T> {
    pub fn new(transport: T) -> Self {
        Self {
            transport,
            quote_timeout_ms: 8_000,
            trade_timeout_ms: 6_000,
            market_timeout_ms: 12_000,
        }
    }
    pub fn fetch_aquote(&self, symbols: &[String]) -> Result<QuoteEnvelope, DataError> {
        if symbols.is_empty() {
            return Err(DataError::InvalidRequest("missing symbols param".into()));
        }
        let mut r = HttpRequest::get("/api/aquote", self.quote_timeout_ms);
        r.query.push(("symbols".into(), symbols.join(",")));
        parse_aquote_json(&response_json(self.transport.send(&r)?, "/api/aquote")?)
    }
    pub fn fetch_atrade(&self, symbol: &str) -> Result<TradeEnvelope, DataError> {
        required(symbol, "symbol")?;
        let mut r = HttpRequest::get("/api/atrade", self.trade_timeout_ms);
        r.query.push(("symbol".into(), symbol.into()));
        parse_atrade_json(&response_json(self.transport.send(&r)?, "/api/atrade")?)
    }
    pub fn fetch_amarket(&self) -> Result<MarketEnvelope, DataError> {
        let r = HttpRequest::get("/api/amarket", self.market_timeout_ms);
        parse_amarket_json(&response_json(self.transport.send(&r)?, "/api/amarket")?)
    }
}

pub fn sina_line_to_value(line: &str) -> Option<Value> {
    let (left, rest) = line.split_once("=\"")?;
    let code = left.strip_prefix("var hq_str_")?;
    let payload = rest.split('"').next()?;
    let fields: Vec<&str> = payload.split(',').collect();
    if fields.len() < 32 {
        return None;
    }
    let price: f64 = fields.get(3)?.parse().ok()?;
    let prev: f64 = fields.get(2)?.parse().ok()?;
    if price == 0.0 && prev == 0.0 {
        return None;
    }
    let market = code.get(..2).unwrap_or("");
    let suffix = match market {
        "sh" => ".SS",
        "sz" => ".SZ",
        "bj" => ".BJ",
        _ => "",
    };
    let symbol = format!("{}{}", code.get(2..)?, suffix);
    let levels = |start: usize| {
        (0..5)
            .filter_map(|i| {
                let volume: f64 = fields.get(start + i * 2)?.parse().ok()?;
                let price: f64 = fields.get(start + i * 2 + 1)?.parse().ok()?;
                if price > 0.0 {
                    Some(json!({"price": price, "lots": (volume / 100.0).round()}))
                } else {
                    None
                }
            })
            .collect::<Vec<_>>()
    };
    Some(
        json!({"symbol": symbol, "name": fields[0], "price": price, "prevClose": prev, "open": fields[1].parse::<f64>().ok()?, "high": fields[4].parse::<f64>().ok()?, "low": fields[5].parse::<f64>().ok()?, "volume": fields[8].parse::<f64>().ok()?, "amount": fields[9].parse::<f64>().ok()?, "bids": levels(10), "asks": levels(20), "ts": format!("{} {}", fields[30], fields[31])}),
    )
}
