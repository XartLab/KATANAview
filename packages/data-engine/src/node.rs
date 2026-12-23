// SPDX-License-Identifier: AGPL-3.0-only
//! Node 绑定（napi）。服务是 Node 进程，直接加载这个原生模块调用，不另起进程、不走 HTTP（#2499「Rust 怎么进服务」）。
//!
//! 过界的数据是按列的：文字列是字符串数组，数字列是 `Float64Array`。数字列里的空在 JS 这边是 NaN（进来的 NaN 也当空），
//! 日期是 `YYYY-MM-DD` 的字符串，整数列（毫秒时间戳）也走 `Float64Array`（2^53 以内不丢精度）。
//! 干活都在 libuv 的线程池里（`AsyncTask`），不占 JS 线程。

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use napi::bindgen_prelude::{AsyncTask, Buffer, Float32Array, Float64Array, Int32Array, Uint32Array};
use napi::{Env, Task};
use napi_derive::napi;
use polars::prelude::*;

use crate::error::EngineError;
use crate::lake::LocalLake;
use crate::schema::{self, ColumnType};
use crate::storage::{ScanRequest, Storage, day_to_epoch, epoch_to_day};

impl From<EngineError> for napi::Error {
    fn from(error: EngineError) -> Self {
        // 调用方给错东西（InvalidArg）与湖本身出错（GenericFailure）分开，JS 那边按 code 区分。
        let status = match error {
            EngineError::Invalid(_) => napi::Status::InvalidArg,
            _ => napi::Status::GenericFailure,
        };
        napi::Error::new(status, error.to_string())
    }
}

/// 一列。写入时 `strings` 与 `numbers` 给且只给一个。
/// 读出来的文字列与日期列是字典编码的：`dictionary` 是去重后的值，`codes` 是每行在字典里的下标（空是 -1）。
/// 全市场一年的代码列有一百多万行、只有五千多个不同的值；逐行造 JS 字符串是过界最慢的一步（2026-11-30 实测，见 README）。
#[napi(object)]
pub struct NativeColumn {
    pub name: String,
    pub strings: Option<Vec<Option<String>>>,
    pub numbers: Option<Float64Array>,
    pub dictionary: Option<Vec<String>>,
    pub codes: Option<Int32Array>,
}

#[napi(object)]
pub struct NativeScanOptions {
    pub columns: Option<Vec<String>>,
    pub from: Option<String>,
    pub to: Option<String>,
    pub symbols: Option<Vec<String>>,
}

#[napi(object)]
pub struct NativeAppendResult {
    pub rows: u32,
    pub replaced: bool,
}

/// 线程池里算出来的一列（还没变成 JS 的值）。
enum PlainColumn {
    Coded(String, Vec<String>, Vec<i32>),
    Numbers(String, Vec<f64>),
}

/// 在线程池里跑一个闭包，回到 JS 线程再把结果变成 JS 的值。
pub struct Job<T, J> {
    work: Option<Box<dyn FnOnce() -> crate::Result<T> + Send>>,
    finish: fn(T) -> J,
}

impl<T: Send + 'static, J: napi::bindgen_prelude::ToNapiValue + napi::bindgen_prelude::TypeName + 'static> Task
    for Job<T, J>
{
    type Output = T;
    type JsValue = J;

    fn compute(&mut self) -> napi::Result<T> {
        let work = self.work.take().expect("一个任务只跑一次");
        Ok(work()?)
    }

    fn resolve(&mut self, _env: Env, output: T) -> napi::Result<J> {
        Ok((self.finish)(output))
    }
}

fn job<T: Send + 'static, J: napi::bindgen_prelude::ToNapiValue + napi::bindgen_prelude::TypeName + 'static>(
    work: impl FnOnce() -> crate::Result<T> + Send + 'static,
    finish: fn(T) -> J,
) -> AsyncTask<Job<T, J>> {
    AsyncTask::new(Job {
        work: Some(Box::new(work)),
        finish,
    })
}

#[napi]
pub struct NativeLake {
    inner: Arc<LocalLake>,
}

#[napi]
impl NativeLake {
    /// 打开（没有就建）目录 `dir` 下的湖。会清掉上次没写完的东西，所以是同步的、只在启动时调一次。
    #[napi(factory)]
    pub fn open(dir: String) -> napi::Result<NativeLake> {
        Ok(NativeLake {
            inner: Arc::new(LocalLake::open(dir)?),
        })
    }

    #[napi]
    pub fn days(&self, table: String) -> AsyncTask<Job<Vec<String>, Vec<String>>> {
        let lake = self.inner.clone();
        job(move || lake.days(&table), |days| days)
    }

    #[napi]
    pub fn append(
        &self,
        table: String,
        day: String,
        columns: Vec<NativeColumn>,
    ) -> napi::Result<AsyncTask<Job<(usize, bool), NativeAppendResult>>> {
        // JS 的值只能在 JS 线程上读：这里先抄成帧，写文件与提交放到线程池。
        let frame = frame_of(&table, columns)?;
        let lake = self.inner.clone();
        Ok(job(
            move || {
                lake.append(&table, &day, frame)
                    .map(|outcome| (outcome.rows, outcome.replaced))
            },
            |(rows, replaced)| NativeAppendResult {
                rows: rows as u32,
                replaced,
            },
        ))
    }

    #[napi]
    pub fn scan(
        &self,
        table: String,
        options: NativeScanOptions,
    ) -> AsyncTask<Job<Vec<PlainColumnBox>, Vec<NativeColumn>>> {
        let lake = self.inner.clone();
        let (wanted, request) = scan_request(options);
        job(
            move || plain_columns(&sorted_scan(&lake, &table, &wanted, &request)?),
            |columns| columns.into_iter().map(|column| column.0.into()).collect(),
        )
    }

    /// 同 `scan`，但整块按 Arrow IPC 流给（一个 Buffer）。过界只是一次内存拷贝，行再多也不逐个造 JS 的值；
    /// 读的那一头用任何 Arrow 的实现解（apache-arrow、DuckDB、Polars），也可以原样转发出去。
    #[napi]
    pub fn scan_arrow(&self, table: String, options: NativeScanOptions) -> AsyncTask<Job<Vec<u8>, Buffer>> {
        let lake = self.inner.clone();
        let (wanted, request) = scan_request(options);
        job(
            move || {
                let mut frame = sorted_scan(&lake, &table, &wanted, &request)?;
                let mut bytes = Vec::new();
                // 用老一档的 Arrow 类型（LargeUtf8，不用 Utf8View）：JS 那边的 Arrow 实现不一定认新的视图类型。
                IpcStreamWriter::new(&mut bytes)
                    .with_compat_level(CompatLevel::oldest())
                    .finish(&mut frame)?;
                Ok(bytes)
            },
            Buffer::from,
        )
    }
}

fn scan_request(options: NativeScanOptions) -> (Vec<String>, ScanRequest) {
    let wanted = options.columns.unwrap_or_default();
    let request = ScanRequest {
        columns: wanted.clone(),
        from: options.from,
        to: options.to,
        symbols: options.symbols,
    };
    (wanted, request)
}

/// 行序一律先日期后代码：同一批行不管要哪几列，行序都一样（分两次要不同的列也能按行对上）。
fn sorted_scan(lake: &LocalLake, table: &str, wanted: &[String], request: &ScanRequest) -> crate::Result<DataFrame> {
    // 调用方写重了列：按调用方给的查（加上排序列以后就分不清是谁重的）。
    for (index, name) in wanted.iter().enumerate() {
        if wanted[..index].contains(name) {
            return Err(EngineError::Invalid(format!("列写重了：{name}")));
        }
    }
    // 行序由存储接口保证（先日期后代码），这里不再排。
    Ok(lake.scan(table, request)?.collect()?)
}

/// `PlainColumn` 包一层：napi 的宏要求任务的类型是公开的。
pub struct PlainColumnBox(PlainColumn);

impl From<PlainColumn> for NativeColumn {
    fn from(column: PlainColumn) -> Self {
        match column {
            PlainColumn::Coded(name, dictionary, codes) => NativeColumn {
                name,
                strings: None,
                numbers: None,
                dictionary: Some(dictionary),
                codes: Some(Int32Array::new(codes)),
            },
            PlainColumn::Numbers(name, values) => NativeColumn {
                name,
                strings: None,
                numbers: Some(Float64Array::new(values)),
                dictionary: None,
                codes: None,
            },
        }
    }
}

fn invalid(message: String) -> napi::Error {
    EngineError::Invalid(message).into()
}

fn frame_of(table: &str, columns: Vec<NativeColumn>) -> napi::Result<DataFrame> {
    let def = schema::table(table).ok_or_else(|| invalid(format!("没有这张表：{table}")))?;
    let mut built = Vec::with_capacity(columns.len());
    for column in columns {
        let Some(kind) = def.column(&column.name).map(|column| column.kind) else {
            return Err(invalid(format!("表 {table} 没有这一列：{}", column.name)));
        };
        let name: PlSmallStr = column.name.as_str().into();
        let series = match (kind, column.strings, column.numbers) {
            (ColumnType::Text, Some(values), None) => Column::new(name, values),
            (ColumnType::Date, Some(values), None) => {
                let mut days = Vec::with_capacity(values.len());
                for value in values {
                    days.push(match value {
                        None => None,
                        Some(day) => {
                            Some(day_to_epoch(&day).ok_or_else(|| invalid(format!("日期要写成 YYYY-MM-DD：{day}")))?)
                        }
                    });
                }
                Column::new(name, days)
                    .cast(&DataType::Date)
                    .map_err(EngineError::from)?
            }
            (ColumnType::Float, None, Some(values)) => Column::new(
                name,
                values
                    .iter()
                    .map(|value| (!value.is_nan()).then_some(*value))
                    .collect::<Vec<_>>(),
            ),
            (ColumnType::Int, None, Some(values)) => {
                let mut whole = Vec::with_capacity(values.len());
                for value in values.iter() {
                    whole.push(if value.is_nan() {
                        None
                    } else if value.fract() != 0.0 || value.abs() > 9_007_199_254_740_992.0 {
                        return Err(invalid(format!("{} 列要整数，给的是 {value}", column.name)));
                    } else {
                        Some(*value as i64)
                    });
                }
                Column::new(name, whole)
            }
            (ColumnType::Text | ColumnType::Date, _, _) => {
                return Err(invalid(format!("{} 列要字符串数组", column.name)));
            }
            (ColumnType::Float | ColumnType::Int, _, _) => {
                return Err(invalid(format!("{} 列要 Float64Array", column.name)));
            }
        };
        built.push(series);
    }
    let height = built.first().map_or(0, Column::len);
    if built.iter().any(|column| column.len() != height) {
        return Err(invalid("各列的长度不一样".into()));
    }
    Ok(DataFrame::new_infer_height(built).map_err(EngineError::from)?)
}

fn plain_columns(frame: &DataFrame) -> crate::Result<Vec<PlainColumnBox>> {
    let mut out = Vec::with_capacity(frame.width());
    for column in frame.columns() {
        let name = column.name().to_string();
        let series = column.as_materialized_series();
        let plain = match series.dtype() {
            DataType::String => {
                let (dictionary, codes) = encode(series.str()?.iter());
                PlainColumn::Coded(name, dictionary.into_iter().map(str::to_string).collect(), codes)
            }
            DataType::Date => {
                let days = series.cast(&DataType::Int32)?;
                let (dictionary, codes) = encode(days.i32()?.iter());
                PlainColumn::Coded(name, dictionary.into_iter().map(epoch_to_day).collect(), codes)
            }
            DataType::Int64 => PlainColumn::Numbers(
                name,
                series
                    .i64()?
                    .iter()
                    .map(|value| value.map_or(f64::NAN, |v| v as f64))
                    .collect(),
            ),
            _ => {
                let floats = series.cast(&DataType::Float64)?;
                PlainColumn::Numbers(
                    name,
                    floats.f64()?.iter().map(|value| value.unwrap_or(f64::NAN)).collect(),
                )
            }
        };
        out.push(PlainColumnBox(plain));
    }
    Ok(out)
}

/// 字典编码：去重后的值（按头一次出现的先后）与每行的下标，空是 -1。
fn encode<T: std::hash::Hash + Eq + Copy>(values: impl Iterator<Item = Option<T>>) -> (Vec<T>, Vec<i32>) {
    let mut seen: std::collections::HashMap<T, i32> = std::collections::HashMap::new();
    let mut dictionary = Vec::new();
    let codes = values
        .map(|value| match value {
            None => -1,
            Some(value) => *seen.entry(value).or_insert_with(|| {
                dictionary.push(value);
                dictionary.len() as i32 - 1
            }),
        })
        .collect();
    (dictionary, codes)
}

// A 股盘面计算的模拟全市场（ashare::sim），只给本机服务的模拟行情源用。比例都是小数。

/// 主线的标签过滤（不给的项用 TSP 的默认：成分 4–600、黑名单空）。
#[napi(object)]
pub struct NativeMainlineFilter {
    pub min_members: Option<u32>,
    pub max_members: Option<u32>,
    pub blacklist: Option<Vec<String>>,
}

fn filter_of(filter: Option<NativeMainlineFilter>) -> crate::ashare::mainline::Filter {
    let mut out = crate::ashare::mainline::Filter::default();
    if let Some(f) = filter {
        if let Some(v) = f.min_members {
            out.min_members = v as usize;
        }
        if let Some(v) = f.max_members {
            out.max_members = v as usize;
        }
        if let Some(v) = f.blacklist {
            out.blacklist = v;
        }
    }
    out
}

#[napi(object)]
pub struct NativePhaseDay {
    pub date: String,
    pub phase: String,
    pub state: Option<String>,
    pub height: u32,
    pub first_board: u32,
    pub ge2: u32,
    pub ge3: u32,
    pub ge5: u32,
    pub ladder_completeness: Option<f64>,
    pub promo_pool: u32,
    pub promo_rate: Option<f64>,
    pub seal_rate: Option<f64>,
}

#[napi(object)]
pub struct NativeMainlineRow {
    pub rank: u32,
    pub member: String,
    pub score: f64,
    pub limit_up_count: u32,
    pub ge2_count: u32,
    pub max_boards: u32,
    pub boards_sum: u32,
    pub rungs_filled: u32,
    pub leader_symbol: String,
    pub leader_name: Option<String>,
}

#[napi(object)]
pub struct NativeEdgeRow {
    pub symbol: String,
    pub name: String,
    pub board: String,
    pub st: bool,
    pub close: Option<f64>,
    pub change: Option<f64>,
    pub deviate3: Option<f64>,
    pub threshold3: Option<f64>,
    pub closeness3: Option<f64>,
    pub deviate10: Option<f64>,
    pub threshold10: Option<f64>,
    pub closeness10: Option<f64>,
    pub deviate30: Option<f64>,
    pub threshold30: Option<f64>,
    pub closeness30: Option<f64>,
    pub max_closeness: f64,
    pub status: String,
}

fn kind_of(kind: &str) -> napi::Result<crate::ashare::mainline::Kind> {
    match kind {
        "concept" => Ok(crate::ashare::mainline::Kind::Concept),
        "industry" => Ok(crate::ashare::mainline::Kind::Industry),
        other => Err(EngineError::Invalid(format!("不认识的板块维度：{other}")).into()),
    }
}

fn direction_of(direction: &str) -> napi::Result<crate::ashare::ladder::Direction> {
    match direction {
        "up" => Ok(crate::ashare::ladder::Direction::Up),
        "down" => Ok(crate::ashare::ladder::Direction::Down),
        other => Err(EngineError::Invalid(format!("不认识的方向：{other}")).into()),
    }
}

type PhaseRow = (crate::ashare::phase::LadderDay, crate::ashare::phase::Phase);

fn phase_days_out(rows: Vec<PhaseRow>) -> Vec<NativePhaseDay> {
    rows.into_iter()
        .map(|(day, phase)| NativePhaseDay {
            date: day.date,
            phase: phase.key().to_string(),
            state: day.state,
            height: day.height,
            first_board: day.first_board,
            ge2: day.ge2,
            ge3: day.ge3,
            ge5: day.ge5,
            ladder_completeness: day.completeness,
            promo_pool: day.promo_pool,
            promo_rate: day.promo_rate,
            seal_rate: day.seal_rate,
        })
        .collect()
}

/// `dates` 从早到晚、含预热的交易日；回最后 `keep` 天。
#[napi]
pub fn sim_ashare_market_phase(dates: Vec<String>, keep: u32) -> napi::Result<Vec<NativePhaseDay>> {
    Ok(phase_days_out(crate::ashare::sim::market_phase(&dates, keep as usize)?))
}

fn mainline_out(
    rows: Vec<crate::ashare::mainline::MainlineRow>,
    names: &HashMap<String, String>,
) -> Vec<NativeMainlineRow> {
    rows.into_iter()
        .map(|row| NativeMainlineRow {
            leader_name: names.get(&row.leader_symbol).cloned(),
            rank: row.rank,
            member: row.member,
            score: row.score,
            limit_up_count: row.limit_up_count,
            ge2_count: row.ge2_count,
            max_boards: row.max_boards,
            boards_sum: row.boards_sum,
            rungs_filled: row.rungs_filled,
            leader_symbol: row.leader_symbol,
        })
        .collect()
}

/// `dates` 的最后一天的主线排行；`kind` 是 concept 或 industry。
#[napi]
pub fn sim_ashare_mainline(
    dates: Vec<String>,
    kind: String,
    filter: Option<NativeMainlineFilter>,
) -> napi::Result<Vec<NativeMainlineRow>> {
    let (rows, names) = crate::ashare::sim::mainline(&dates, kind_of(&kind)?, &filter_of(filter))?;
    Ok(mainline_out(rows, &names))
}

fn edges_out(rows: Vec<crate::ashare::abnormal::EdgeRow>) -> Vec<NativeEdgeRow> {
    rows.into_iter()
        .map(|row| {
            let [w3, w10, w30] = row.windows;
            NativeEdgeRow {
                symbol: row.symbol,
                name: row.name,
                board: row.board.key().to_string(),
                st: row.st,
                close: row.close,
                change: row.change,
                deviate3: w3.map(|w| w.value),
                threshold3: w3.map(|w| w.threshold),
                closeness3: w3.map(|w| w.closeness),
                deviate10: w10.map(|w| w.value),
                threshold10: w10.map(|w| w.threshold),
                closeness10: w10.map(|w| w.closeness),
                deviate30: w30.map(|w| w.value),
                threshold30: w30.map(|w| w.threshold),
                closeness30: w30.map(|w| w.closeness),
                max_closeness: row.max_closeness,
                status: row.status.to_string(),
            }
        })
        .collect()
}

#[napi]
pub fn sim_ashare_abnormal_edge(dates: Vec<String>) -> napi::Result<Vec<NativeEdgeRow>> {
    Ok(edges_out(crate::ashare::sim::abnormal_edge(&dates)?))
}

#[napi(object)]
pub struct NativePhaseSegment {
    pub phase: String,
    pub start: String,
    pub end: String,
    pub days: u32,
    pub avg_height: f64,
    pub avg_first_board: f64,
    pub avg_ge2: f64,
    pub avg_promo: Option<f64>,
    pub avg_seal_rate: f64,
    pub next_phase: Option<String>,
    /// 段内主导主线前 3，「名字 进前 5 的天数」用「 · 」连起来；没有成分可用是空。
    pub mainlines: Option<String>,
    pub leader_symbol: Option<String>,
    pub leader_name: Option<String>,
}

#[napi(object)]
pub struct NativeMainlineLeader {
    pub rank: u32,
    pub member: String,
    pub top1_days: u32,
    pub avg_score: f64,
    pub max_boards: u32,
}

type SegmentRow = (
    crate::ashare::phase::Segment,
    Option<Vec<crate::ashare::mainline::SegmentMainline>>,
);

fn segments_out(rows: Vec<SegmentRow>, names: &HashMap<String, String>) -> Vec<NativePhaseSegment> {
    rows.into_iter()
        .map(|(segment, top)| {
            let leader = top
                .as_ref()
                .and_then(|top| top.first())
                .map(|m| m.leader_symbol.clone());
            NativePhaseSegment {
                phase: segment.phase.key().to_string(),
                start: segment.start,
                end: segment.end,
                days: segment.days,
                avg_height: segment.avg_height,
                avg_first_board: segment.avg_first_board,
                avg_ge2: segment.avg_ge2,
                avg_promo: segment.avg_promo,
                avg_seal_rate: segment.avg_seal_rate,
                next_phase: segment.next.map(|p| p.key().to_string()),
                mainlines: top.map(|top| {
                    top.iter()
                        .map(|m| format!("{} {}", m.member, m.top5_days))
                        .collect::<Vec<_>>()
                        .join(" · ")
                }),
                leader_name: leader.as_ref().and_then(|symbol| names.get(symbol).cloned()),
                leader_symbol: leader,
            }
        })
        .collect()
}

fn leaders_out(rows: Vec<crate::ashare::mainline::Leader>) -> Vec<NativeMainlineLeader> {
    rows.into_iter()
        .enumerate()
        .map(|(i, leader)| NativeMainlineLeader {
            rank: i as u32 + 1,
            member: leader.member,
            top1_days: leader.top1_days,
            avg_score: leader.avg_score,
            max_boards: leader.max_boards,
        })
        .collect()
}

/// 最后 `keep` 天的阶段段（`dates` 含预热的日子）。
#[napi]
pub fn sim_ashare_phase_segments(
    dates: Vec<String>,
    keep: u32,
    filter: Option<NativeMainlineFilter>,
) -> napi::Result<Vec<NativePhaseSegment>> {
    let rows = crate::ashare::sim::phase_segments(&dates, keep as usize, &filter_of(filter))?;
    Ok(segments_out(rows, &crate::ashare::sim::names()))
}

/// 最后 `keep` 天里当过第一的主线。
#[napi]
pub fn sim_ashare_mainline_leaders(
    dates: Vec<String>,
    keep: u32,
    kind: String,
    filter: Option<NativeMainlineFilter>,
) -> napi::Result<Vec<NativeMainlineLeader>> {
    Ok(leaders_out(crate::ashare::sim::mainline_leaders(
        &dates,
        keep as usize,
        kind_of(&kind)?,
        &filter_of(filter),
    )?))
}

#[napi(object)]
pub struct NativeLadderRow {
    pub symbol: String,
    pub name: String,
    pub boards: u32,
    pub status: String,
    pub change: Option<f64>,
    pub close: f64,
    pub one_word: bool,
    pub tier_sealed: u32,
    pub tier_candidates: Option<u32>,
}

fn ladder_out(rows: Vec<crate::ashare::ladder::LadderRow>) -> Vec<NativeLadderRow> {
    rows.into_iter()
        .map(|row| NativeLadderRow {
            symbol: row.symbol,
            name: row.name,
            boards: row.boards,
            status: row.status.to_string(),
            change: row.change,
            close: row.close,
            one_word: row.one_word,
            tier_sealed: row.tier_sealed,
            tier_candidates: row.tier_candidates,
        })
        .collect()
}

/// `dates` 最后一天的连板（up）或连跌（down）梯队。
#[napi]
pub fn sim_ashare_limit_ladder(dates: Vec<String>, direction: String) -> napi::Result<Vec<NativeLadderRow>> {
    Ok(ladder_out(crate::ashare::sim::limit_ladder(
        &dates,
        direction_of(&direction)?,
    )?))
}

#[napi(object)]
pub struct NativeRotationRow {
    pub member: String,
    pub latest_rank: u32,
    pub earliest_rank: u32,
    pub rank_change: i32,
    pub avg_rank: f64,
    pub rank_std: f64,
    pub latest_change: f64,
    /// 进了哪几类（persistent、rising、fading、institutional、hot_money），逗号连起来；第一个是主信号。
    pub signals: String,
    pub signal: Option<String>,
    /// 从早到晚的平均涨幅（小数），JSON 数组。
    pub pcts: String,
    /// 从区间首日起的累计涨幅（小数），JSON 数组，给行内迷你线。
    pub cumulative: String,
    pub ranks: String,
}

#[napi(object)]
pub struct NativeMemberStock {
    pub symbol: String,
    pub name: String,
    /// 停牌是空。
    pub change: Option<f64>,
    pub boards: u32,
    pub amount: Option<f64>,
}

fn rotation_out(rows: Vec<crate::ashare::rotation::MemberTrend>) -> Vec<NativeRotationRow> {
    let json = |values: Vec<String>| format!("[{}]", values.join(","));
    rows.into_iter()
        .map(|t| {
            let latest = *t.ranks.last().unwrap_or(&0);
            let earliest = *t.ranks.first().unwrap_or(&0);
            NativeRotationRow {
                latest_rank: latest,
                earliest_rank: earliest,
                rank_change: earliest as i32 - latest as i32,
                avg_rank: t.avg_rank,
                rank_std: t.rank_std,
                latest_change: *t.pcts.last().unwrap_or(&0.0),
                signals: t.signals.iter().map(|s| s.key()).collect::<Vec<_>>().join(","),
                signal: t.signals.first().map(|s| s.key().to_string()),
                pcts: json(t.pcts.iter().map(|p| p.to_string()).collect()),
                cumulative: json(
                    t.pcts
                        .iter()
                        .scan(1.0, |acc, p| {
                            *acc *= 1.0 + p;
                            Some(((*acc - 1.0) * 10_000.0).round() / 10_000.0)
                        })
                        .map(|v: f64| v.to_string())
                        .collect(),
                ),
                ranks: json(t.ranks.iter().map(|r| r.to_string()).collect()),
                member: t.member,
            }
        })
        .collect()
}

fn members_out(rows: Vec<crate::ashare::cycle::MemberStock>) -> Vec<NativeMemberStock> {
    rows.into_iter()
        .map(|m| NativeMemberStock {
            symbol: m.symbol,
            name: m.name,
            change: m.change,
            boards: m.boards,
            amount: m.amount,
        })
        .collect()
}

/// 最后 `keep` 天的板块涨幅轮动（`dates` 含前面走连板的日子）。
#[napi]
pub fn sim_ashare_board_rotation(dates: Vec<String>, keep: u32, kind: String) -> napi::Result<Vec<NativeRotationRow>> {
    Ok(rotation_out(crate::ashare::sim::board_rotation(
        &dates,
        keep as usize,
        kind_of(&kind)?,
    )?))
}

/// `dates` 最后一天一个概念（行业）的成分股。
#[napi]
pub fn sim_ashare_board_members(dates: Vec<String>, member: String) -> napi::Result<Vec<NativeMemberStock>> {
    Ok(members_out(crate::ashare::sim::board_members(&dates, &member)?))
}

// 真实的全市场日线（ashare::tape）：服务把日线存档按天交进来，八张表都从这一份出。

use crate::ashare::cycle::{self, Members, Tape};
use crate::ashare::tape::{Archive, Until, Update};

#[napi(object)]
pub struct NativeNameChange {
    pub stock: u32,
    pub from: u32,
    pub name: String,
}

#[napi(object)]
pub struct NativeBench {
    pub key: String,
    pub close: Float64Array,
    pub prev_close: Float64Array,
}

/// 见 index.ts 的 AshareTapeUpdate。
#[napi(object)]
pub struct NativeTapeUpdate {
    pub dates: Vec<String>,
    pub stored: Vec<bool>,
    pub symbols: Vec<String>,
    pub free: Uint32Array,
    pub names: Vec<NativeNameChange>,
    pub bench: Vec<NativeBench>,
    pub days: Uint32Array,
    pub open: Float32Array,
    pub high: Float32Array,
    pub low: Float32Array,
    pub close: Float32Array,
    pub prev_close: Float32Array,
    pub limit_up: Float32Array,
    pub limit_down: Float32Array,
    pub amount: Float64Array,
}

#[napi(object)]
pub struct NativeMemberColumns {
    pub symbols: Vec<String>,
    pub names: Vec<String>,
}

#[napi]
pub struct NativeAshareMembers {
    inner: Arc<Members>,
}

#[napi]
impl NativeAshareMembers {
    #[napi(constructor)]
    pub fn new(concept: NativeMemberColumns, industry: NativeMemberColumns) -> NativeAshareMembers {
        let pairs = |columns: NativeMemberColumns| columns.symbols.into_iter().zip(columns.names).collect();
        NativeAshareMembers {
            inner: Arc::new(Members {
                concept: pairs(concept),
                industry: pairs(industry),
            }),
        }
    }

    #[napi(getter)]
    pub fn pairs(&self) -> u32 {
        (self.inner.concept.len() + self.inner.industry.len()) as u32
    }
}

#[napi]
pub struct NativeAshareTape {
    /// 在算的那几张各拿着一份引用（线程池里），所以里面的格子不会在半路上变，见 `update`。
    /// 套一层锁是因为 napi 在异步的方法没算完时不许再借 `&mut self`；只有 JS 线程碰它，锁不会等。
    inner: Mutex<Arc<Archive>>,
}

fn day_at(archive: &Archive, end: u32) -> crate::Result<Until<'_>> {
    archive
        .until(end as usize)
        .ok_or_else(|| EngineError::Invalid(format!("第 {end} 天没有日线")))
}

fn names_at(tape: &Until<'_>) -> HashMap<String, String> {
    let last = tape.dates().len() - 1;
    (0..tape.stocks())
        .map(|s| (tape.symbol(s).to_string(), tape.name(s, last).to_string()))
        .collect()
}

#[napi]
impl NativeAshareTape {
    #[napi(constructor)]
    #[allow(clippy::new_without_default)]
    pub fn new() -> NativeAshareTape {
        NativeAshareTape {
            inner: Mutex::default(),
        }
    }

    /// 写进一批。这时没有哪张表在算就原地改；有在算的（`inner` 还有别的引用）就先复制一份再改，它们照旧算完手上那一版，旧的那份随最后一张算完放掉。
    #[napi]
    pub fn update(&self, update: NativeTapeUpdate) -> napi::Result<()> {
        Ok(Arc::make_mut(&mut self.lock()).update(Update {
            dates: update.dates,
            stored: update.stored,
            symbols: update.symbols,
            free: update.free.to_vec(),
            names: update.names.into_iter().map(|n| (n.stock, n.from, n.name)).collect(),
            bench: update
                .bench
                .into_iter()
                .map(|b| {
                    let days = b.close.iter().copied().zip(b.prev_close.iter().copied()).collect();
                    (b.key, days)
                })
                .collect(),
            days: update.days.to_vec(),
            open: update.open.to_vec(),
            high: update.high.to_vec(),
            low: update.low.to_vec(),
            close: update.close.to_vec(),
            prev_close: update.prev_close.to_vec(),
            limit_up: update.limit_up.to_vec(),
            limit_down: update.limit_down.to_vec(),
            amount: update.amount.to_vec(),
        })?)
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Arc<Archive>> {
        // 锁里只换 Arc 或写格子，不会半路 panic；真坏了也照用里面的那份。
        self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn archive(&self) -> Arc<Archive> {
        Arc::clone(&self.lock())
    }

    #[napi]
    pub fn usable_days(&self, end: u32) -> u32 {
        self.archive()
            .until(end as usize)
            .map_or(0, |tape| tape.usable() as u32)
    }

    #[napi]
    pub fn market_phase(
        &self,
        end: u32,
        days: u32,
    ) -> napi::Result<AsyncTask<Job<Vec<PhaseRow>, Vec<NativePhaseDay>>>> {
        let archive = self.archive();
        Ok(job(
            move || {
                let tape = day_at(&archive, end)?;
                cycle::market_phase(&tape, tape.usable().min(days as usize))
            },
            phase_days_out,
        ))
    }

    #[napi]
    pub fn phase_segments(
        &self,
        end: u32,
        days: u32,
        members: Option<&NativeAshareMembers>,
        filter: Option<NativeMainlineFilter>,
    ) -> napi::Result<AsyncTask<Job<Vec<NativePhaseSegment>, Vec<NativePhaseSegment>>>> {
        let archive = self.archive();
        let members = members.map(|members| Arc::clone(&members.inner));
        let filter = filter_of(filter);
        Ok(job(
            move || {
                let tape = day_at(&archive, end)?;
                let keep = tape.usable().min(days as usize);
                let rows = cycle::phase_segments(&tape, keep, members.as_deref(), &filter)?;
                Ok(segments_out(rows, &names_at(&tape)))
            },
            |rows| rows,
        ))
    }

    #[napi]
    pub fn limit_ladder(
        &self,
        end: u32,
        direction: String,
    ) -> napi::Result<AsyncTask<Job<Vec<crate::ashare::ladder::LadderRow>, Vec<NativeLadderRow>>>> {
        let archive = self.archive();
        let direction = direction_of(&direction)?;
        Ok(job(
            move || cycle::limit_ladder(&day_at(&archive, end)?, direction),
            ladder_out,
        ))
    }

    #[napi]
    pub fn abnormal_edge(
        &self,
        end: u32,
    ) -> napi::Result<AsyncTask<Job<Vec<crate::ashare::abnormal::EdgeRow>, Vec<NativeEdgeRow>>>> {
        let archive = self.archive();
        Ok(job(
            move || {
                let tape = day_at(&archive, end)?;
                Ok(cycle::abnormal_edge(&tape, |key, from| tape.bench(key, from)))
            },
            edges_out,
        ))
    }

    #[napi]
    pub fn mainline(
        &self,
        end: u32,
        members: &NativeAshareMembers,
        kind: String,
        filter: Option<NativeMainlineFilter>,
    ) -> napi::Result<AsyncTask<Job<Vec<NativeMainlineRow>, Vec<NativeMainlineRow>>>> {
        let (archive, members) = (self.archive(), Arc::clone(&members.inner));
        let (kind, filter) = (kind_of(&kind)?, filter_of(filter));
        Ok(job(
            move || {
                let tape = day_at(&archive, end)?;
                let mut days = cycle::mainline_history(&tape, 1, &members, kind, &filter)?;
                let rows = days.pop().map(|day| day.rows).unwrap_or_default();
                Ok(mainline_out(rows, &names_at(&tape)))
            },
            |rows| rows,
        ))
    }

    #[napi]
    pub fn mainline_leaders(
        &self,
        end: u32,
        days: u32,
        members: &NativeAshareMembers,
        kind: String,
        filter: Option<NativeMainlineFilter>,
    ) -> napi::Result<AsyncTask<Job<Vec<crate::ashare::mainline::Leader>, Vec<NativeMainlineLeader>>>> {
        let (archive, members) = (self.archive(), Arc::clone(&members.inner));
        let (kind, filter) = (kind_of(&kind)?, filter_of(filter));
        Ok(job(
            move || {
                let tape = day_at(&archive, end)?;
                cycle::mainline_leaders(&tape, tape.usable().min(days as usize), &members, kind, &filter)
            },
            leaders_out,
        ))
    }

    #[napi]
    pub fn board_rotation(
        &self,
        end: u32,
        days: u32,
        members: &NativeAshareMembers,
        kind: String,
    ) -> napi::Result<AsyncTask<Job<Vec<crate::ashare::rotation::MemberTrend>, Vec<NativeRotationRow>>>> {
        let (archive, members) = (self.archive(), Arc::clone(&members.inner));
        let kind = kind_of(&kind)?;
        Ok(job(
            move || cycle::board_rotation(&day_at(&archive, end)?, days as usize, &members, kind),
            rotation_out,
        ))
    }

    #[napi]
    pub fn board_members(
        &self,
        end: u32,
        members: &NativeAshareMembers,
        board: String,
    ) -> napi::Result<AsyncTask<Job<Option<Vec<cycle::MemberStock>>, Option<Vec<NativeMemberStock>>>>> {
        let (archive, members) = (self.archive(), Arc::clone(&members.inner));
        Ok(job(
            move || Ok(cycle::board_members(&day_at(&archive, end)?, &members, &board)),
            |rows| rows.map(members_out),
        ))
    }
}

// 模拟行情的 A 股（ashare::market）：目录、当天全市场、板块、涨跌分布、日 K、分钟 K。价格是元，涨跌幅是小数。

#[napi(object)]
pub struct NativeListing {
    pub symbol: String,
    pub name: String,
    pub board: String,
    pub industry: String,
    pub concept: String,
    pub float_shares: f64,
}

#[napi]
pub fn sim_ashare_listing() -> Vec<NativeListing> {
    use crate::ashare::market::{concepts, universe};
    universe()
        .iter()
        .map(|s| NativeListing {
            symbol: s.symbol.clone(),
            name: s.name.clone(),
            board: s.board.key().to_string(),
            industry: crate::ashare::sim::industry_name(s).to_string(),
            concept: concepts()[s.concepts[0]].clone(),
            float_shares: s.float_shares,
        })
        .collect()
}

#[napi(object)]
pub struct NativeDayBar {
    pub date: String,
    pub prev_close: f64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
    pub amount: f64,
}

#[napi(object)]
pub struct NativeUniverseRow {
    pub symbol: String,
    pub prev_close: f64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
    pub amount: f64,
    pub change: f64,
    pub limit_up: f64,
    pub limit_down: f64,
    /// limit_up、broken、limit_down、recovery 或空。
    pub status: Option<String>,
    pub one_word: bool,
    pub up_streak: u32,
    pub down_streak: u32,
    pub prev_up_streak: u32,
    pub prev_status: Option<String>,
    /// 第一次摸到涨停（跌停）价是第几分钟（0–239）。
    pub touch_minute: u32,
    pub breaks: u32,
}

fn status_key(status: crate::ashare::market::Status) -> Option<String> {
    use crate::ashare::market::Status;
    match status {
        Status::None => None,
        Status::LimitUp => Some("limit_up".into()),
        Status::Broken => Some("broken".into()),
        Status::LimitDown => Some("limit_down".into()),
        Status::Recovery => Some("recovery".into()),
    }
}

/// `dates`（模拟市场起点到那天）最后一天的全市场。
#[napi]
pub fn sim_ashare_universe_day(dates: Vec<String>) -> napi::Result<Vec<NativeUniverseRow>> {
    let stocks = crate::ashare::market::universe();
    Ok(crate::ashare::sim::universe_day(&dates)?
        .into_iter()
        .map(|row| {
            let b = row.bar;
            NativeUniverseRow {
                symbol: stocks[row.index].symbol.clone(),
                prev_close: b.prev_close,
                open: b.open,
                high: b.high,
                low: b.low,
                close: b.close,
                volume: b.volume,
                amount: b.amount,
                change: crate::ashare::market::round4(b.change()),
                limit_up: row.limit_up,
                limit_down: row.limit_down,
                status: status_key(b.status),
                one_word: b.one_word,
                up_streak: u32::from(b.up),
                down_streak: u32::from(b.down),
                prev_up_streak: row.prev.map_or(0, |p| u32::from(p.up)),
                prev_status: row.prev.and_then(|p| status_key(p.status)),
                touch_minute: u32::from(b.touch),
                breaks: u32::from(b.breaks),
            }
        })
        .collect())
}

#[napi(object)]
pub struct NativeBoardRow {
    pub code: String,
    pub name: String,
    pub change: f64,
    pub rising: u32,
    pub falling: u32,
    pub leader_symbol: String,
    pub leader_name: String,
    pub leader_change: f64,
    pub amount: f64,
    pub float_cap: f64,
    pub turnover: f64,
    pub net_inflow: f64,
    pub limit_ups: u32,
}

#[napi]
pub fn sim_ashare_boards(dates: Vec<String>, kind: String) -> napi::Result<Vec<NativeBoardRow>> {
    let kind = match kind.as_str() {
        "concept" => crate::ashare::mainline::Kind::Concept,
        "industry" => crate::ashare::mainline::Kind::Industry,
        other => return Err(EngineError::Invalid(format!("不认识的板块类型：{other}")).into()),
    };
    let stocks = crate::ashare::market::universe();
    Ok(crate::ashare::sim::boards(&dates, kind)?
        .into_iter()
        .map(|b| NativeBoardRow {
            leader_symbol: stocks[b.leader].symbol.clone(),
            leader_name: stocks[b.leader].name.clone(),
            code: b.code,
            name: b.name,
            change: b.change,
            rising: b.rising,
            falling: b.falling,
            leader_change: b.leader_change,
            amount: b.amount,
            float_cap: b.float_cap,
            turnover: b.turnover,
            net_inflow: b.net_inflow,
            limit_ups: b.limit_ups,
        })
        .collect())
}

#[napi(object)]
pub struct NativeBreadth {
    /// 涨停、>7%、5–7%、3–5%、0–3%、平、0–3%、3–5%、5–7%、<−7%、跌停。
    pub buckets: Vec<u32>,
    pub amount: f64,
}

#[napi]
pub fn sim_ashare_breadth(dates: Vec<String>) -> napi::Result<NativeBreadth> {
    let (buckets, amount) = crate::ashare::sim::breadth(&dates)?;
    Ok(NativeBreadth {
        buckets: buckets.to_vec(),
        amount,
    })
}

fn stock_index(symbol: &str) -> napi::Result<usize> {
    crate::ashare::market::index_of(symbol)
        .ok_or_else(|| EngineError::Invalid(format!("模拟市场里没有 {symbol}")).into())
}

/// 一只票从 `dates` 第一天起的全部日 K。
#[napi]
pub fn sim_ashare_history(symbol: String, dates: Vec<String>) -> napi::Result<Vec<NativeDayBar>> {
    let s = stock_index(&symbol)?;
    Ok(crate::ashare::market::history(s, &dates)?
        .into_iter()
        .zip(dates)
        .map(|(b, date)| NativeDayBar {
            date,
            prev_close: b.prev_close,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
            volume: b.volume,
            amount: b.amount,
        })
        .collect())
}

/// 一只票 `dates` 最后一天的 240 根分钟 K，按列：开、高、低、收、量。
#[napi(object)]
pub struct NativeMinutes {
    pub open: Float64Array,
    pub high: Float64Array,
    pub low: Float64Array,
    pub close: Float64Array,
    pub volume: Float64Array,
}

#[napi]
pub fn sim_ashare_minutes(symbol: String, dates: Vec<String>) -> napi::Result<NativeMinutes> {
    let s = stock_index(&symbol)?;
    let rows = crate::ashare::market::minutes(s, &dates)?;
    let col = |i: usize| Float64Array::new(rows.iter().map(|r| r[i]).collect());
    Ok(NativeMinutes {
        open: col(0),
        high: col(1),
        low: col(2),
        close: col(3),
        volume: col(4),
    })
}

// ---- 封板盘口（ashare/seal.rs）：真实源与模拟源共用，服务按五档快照调 ----

use crate::ashare::seal;

#[napi(object)]
pub struct NativeSealLevel {
    pub price: f64,
    pub qty: f64,
}

#[napi(object)]
pub struct NativeSealBook {
    pub bids: Vec<NativeSealLevel>,
    pub asks: Vec<NativeSealLevel>,
}

#[napi(object)]
pub struct NativeSealInput {
    pub last: Option<f64>,
    pub limit_up: Option<f64>,
    pub limit_down: Option<f64>,
    pub tick: f64,
    pub book: Option<NativeSealBook>,
    pub pending: Option<String>,
    pub side: Option<String>,
}

#[napi(object)]
pub struct NativeSealVerdict {
    pub status: String,
    pub side: Option<String>,
    pub reason: Option<String>,
    pub price: Option<f64>,
    pub against: Option<f64>,
    pub qty: Option<f64>,
    pub amount: Option<f64>,
}

#[napi(object)]
pub struct NativeSealPoint {
    pub time: f64,
    pub status: String,
    pub side: Option<String>,
    pub amount: Option<f64>,
}

#[napi(object)]
pub struct NativeSealEvent {
    pub time: f64,
    pub kind: String,
    pub side: String,
    pub amount: Option<f64>,
    pub before: Option<f64>,
}

#[napi(object)]
pub struct NativeSealTrailPoint {
    pub minute: f64,
    pub amount: f64,
}

#[napi(object)]
pub struct NativeSealState {
    pub verdict: Option<NativeSealVerdict>,
    pub at: Option<f64>,
    pub events: Vec<NativeSealEvent>,
    pub event_count: u32,
    pub trail: Vec<NativeSealTrailPoint>,
}

fn side_of(text: Option<&str>) -> napi::Result<Option<seal::Side>> {
    match text {
        None => Ok(None),
        Some("up") => Ok(Some(seal::Side::Up)),
        Some("down") => Ok(Some(seal::Side::Down)),
        Some(other) => Err(EngineError::Invalid(format!("不认识的方向：{other}")).into()),
    }
}

fn side_text(side: seal::Side) -> String {
    match side {
        seal::Side::Up => "up",
        seal::Side::Down => "down",
    }
    .to_string()
}

fn status_of(text: &str) -> napi::Result<seal::Status> {
    Ok(match text {
        "real" => seal::Status::Real,
        "fake" => seal::Status::Fake,
        "pending" => seal::Status::Pending,
        "none" => seal::Status::None,
        other => return Err(EngineError::Invalid(format!("不认识的封板状态：{other}")).into()),
    })
}

fn status_text(status: seal::Status) -> String {
    match status {
        seal::Status::Real => "real",
        seal::Status::Fake => "fake",
        seal::Status::Pending => "pending",
        seal::Status::None => "none",
    }
    .to_string()
}

fn reason_of(text: &str) -> napi::Result<seal::Reason> {
    Ok(match text {
        "no_depth" => seal::Reason::NoDepth,
        "historical" => seal::Reason::Historical,
        "not_fetched" => seal::Reason::NotFetched,
        "suspended" => seal::Reason::Suspended,
        other => return Err(EngineError::Invalid(format!("不认识的待定原因：{other}")).into()),
    })
}

fn reason_text(reason: seal::Reason) -> String {
    match reason {
        seal::Reason::NoDepth => "no_depth",
        seal::Reason::Historical => "historical",
        seal::Reason::NotFetched => "not_fetched",
        seal::Reason::Suspended => "suspended",
    }
    .to_string()
}

fn levels(levels: Vec<NativeSealLevel>) -> Vec<seal::Level> {
    levels
        .into_iter()
        .map(|l| seal::Level {
            price: l.price,
            qty: l.qty,
        })
        .collect()
}

fn seal_input(input: NativeSealInput) -> napi::Result<seal::Input> {
    Ok(seal::Input {
        last: input.last.filter(|v| v.is_finite()),
        limit: input.limit_up.zip(input.limit_down),
        tick: input.tick,
        book: input.book.map(|b| seal::Book {
            bids: levels(b.bids),
            asks: levels(b.asks),
        }),
        pending: input.pending.as_deref().map(reason_of).transpose()?,
        side: side_of(input.side.as_deref())?,
    })
}

fn verdict_out(v: seal::Verdict) -> NativeSealVerdict {
    NativeSealVerdict {
        status: status_text(v.status),
        side: v.side.map(side_text),
        reason: v.reason.map(reason_text),
        price: v.price,
        against: v.against,
        qty: v.qty,
        amount: v.amount,
    }
}

fn event_out(e: &seal::Event) -> NativeSealEvent {
    NativeSealEvent {
        time: e.time as f64,
        kind: match e.kind {
            seal::EventKind::Seal => "seal",
            seal::EventKind::Drop => "drop",
            seal::EventKind::Open => "open",
            seal::EventKind::Reseal => "reseal",
        }
        .to_string(),
        side: side_text(e.side),
        amount: e.amount,
        before: e.before,
    }
}

/// 一只票一次五档快照的结论。
#[napi]
pub fn ashare_seal_verdict(input: NativeSealInput) -> napi::Result<NativeSealVerdict> {
    Ok(verdict_out(seal::verdict(&seal_input(input)?)))
}

/// 一串快照的结论从头比，认出的事（首封、骤减、开板、回封）。
#[napi]
pub fn ashare_seal_events(points: Vec<NativeSealPoint>, drop_ratio: Option<f64>) -> napi::Result<Vec<NativeSealEvent>> {
    let mut track = seal::Track::default();
    let mut out = vec![];
    for p in points {
        let point = seal::Point {
            time: p.time as i64,
            status: status_of(&p.status)?,
            side: side_of(p.side.as_deref())?,
            amount: p.amount,
        };
        let (next, event) = seal::change(track, point, drop_ratio.unwrap_or(seal::DROP_RATIO));
        track = next;
        out.extend(event.as_ref().map(event_out));
    }
    Ok(out)
}

/// 当天每只票的封板记录（一个交易日一个，换日由服务新建）。
#[napi]
pub struct NativeSealTracker {
    inner: seal::Tracker,
}

#[napi]
impl NativeSealTracker {
    #[napi(constructor)]
    pub fn new(drop_ratio: Option<f64>) -> Self {
        Self {
            inner: seal::Tracker {
                drop_ratio,
                ..Default::default()
            },
        }
    }

    /// 判一次、记下来；快照时刻不晚于上次取到盘口的时刻时不记，返回 false。
    #[napi]
    pub fn observe(&mut self, symbol: String, time: f64, input: NativeSealInput) -> napi::Result<bool> {
        Ok(self.inner.observe(&symbol, time as i64, &seal_input(input)?))
    }

    /// 这一轮上游没给这只票。
    #[napi]
    pub fn missing(&mut self, symbol: String, time: f64, side: Option<String>) -> napi::Result<()> {
        self.inner.missing(&symbol, time as i64, side_of(side.as_deref())?);
        Ok(())
    }

    #[napi]
    pub fn state(&self, symbol: String) -> Option<NativeSealState> {
        self.inner.histories.get(&symbol).map(|h| NativeSealState {
            verdict: h.verdict.map(verdict_out),
            at: h.at.map(|t| t as f64),
            events: h.events.iter().map(event_out).collect(),
            event_count: h.event_count,
            trail: h
                .trail
                .iter()
                .map(|&(minute, amount)| NativeSealTrailPoint {
                    minute: minute as f64,
                    amount,
                })
                .collect(),
        })
    }
}

// ---- 两市预测成交（ashare/turnover.rs） ----

use crate::ashare::turnover;

#[napi(object)]
pub struct NativeCumPoint {
    pub clock: String,
    pub cum: f64,
}

#[napi(object)]
pub struct NativeCumDay {
    pub date: String,
    pub points: Vec<NativeCumPoint>,
}

#[napi(object)]
pub struct NativeTurnoverRow {
    pub clock: String,
    pub cum_amount: f64,
    pub ratio: Option<f64>,
    pub projected: Option<f64>,
    pub profile_days: u32,
    pub status: String,
    pub prev_total: Option<f64>,
}

fn cum_points(points: Vec<NativeCumPoint>) -> Vec<turnover::CumPoint> {
    points
        .into_iter()
        .map(|p| turnover::CumPoint {
            clock: p.clock,
            cum: p.cum,
        })
        .collect()
}

fn cum_day(day: NativeCumDay) -> turnover::CumDay {
    turnover::CumDay {
        date: day.date,
        points: cum_points(day.points),
    }
}

/// 两个品种的分钟累计按「HH:MM」相加（沪 + 深 = 两市），只留两边都有的分钟。
#[napi]
pub fn ashare_sum_by_clock(a: Vec<NativeCumPoint>, b: Vec<NativeCumPoint>) -> Vec<NativeCumPoint> {
    turnover::sum_by_clock(&cum_points(a), &cum_points(b))
        .into_iter()
        .map(|p| NativeCumPoint {
            clock: p.clock,
            cum: p.cum,
        })
        .collect()
}

/// 所选那天每个已有的分钟一行：r(t)、预测全天、状态。节奏只用 history 里严格早于这天的。
#[napi]
pub fn ashare_turnover_projection(today: NativeCumDay, history: Vec<NativeCumDay>) -> Vec<NativeTurnoverRow> {
    let history: Vec<turnover::CumDay> = history.into_iter().map(cum_day).collect();
    turnover::rows(&cum_day(today), &history)
        .into_iter()
        .map(|row| NativeTurnoverRow {
            clock: row.clock,
            cum_amount: row.cum,
            ratio: row.projection.ratio,
            projected: row.projection.projected,
            profile_days: row.projection.days as u32,
            status: row.projection.status.as_str().to_string(),
            prev_total: row.prev_total,
        })
        .collect()
}

// ---- 情绪曲线（ashare/emotion.rs） ----

use crate::ashare::emotion;

#[napi(object)]
pub struct NativeEmotionBar {
    pub symbol: String,
    pub name: String,
    pub board: String,
    pub limit_percent: Option<f64>,
    pub limit_up: f64,
    pub limit_down: f64,
    pub prev_close: Option<f64>,
    pub high: Option<f64>,
    pub low: Option<f64>,
    pub close: Option<f64>,
    pub prev_streak: Option<u32>,
}

#[napi(object)]
pub struct NativeEmotionMember {
    pub symbol: String,
    pub name: String,
    pub board: String,
    pub limit_percent: f64,
    pub change_percent: f64,
    pub drawdown_percent: f64,
    pub rebound_percent: f64,
    pub prev_streak: Option<u32>,
    pub big_loss: bool,
    pub big_gain: bool,
    pub limit_down_close: bool,
    pub limit_up_close: bool,
}

#[napi(object)]
pub struct NativeEmotionDay {
    pub date: Option<String>,
    pub latest_height: Option<u32>,
    pub big_loss: u32,
    pub big_gain: u32,
    pub pressure_height: Option<u32>,
    pub members: Vec<NativeEmotionMember>,
}

fn emotion_out(date: Option<String>, day: emotion::Day) -> NativeEmotionDay {
    NativeEmotionDay {
        date,
        latest_height: day.latest_height,
        big_loss: day.big_loss,
        big_gain: day.big_gain,
        pressure_height: day.pressure_height,
        members: day
            .members
            .into_iter()
            .map(|m| NativeEmotionMember {
                symbol: m.symbol,
                name: m.name,
                board: m.board,
                limit_percent: m.limit_percent,
                change_percent: m.change_percent,
                drawdown_percent: m.drawdown_percent,
                rebound_percent: m.rebound_percent,
                prev_streak: m.prev_streak,
                big_loss: m.big_loss,
                big_gain: m.big_gain,
                limit_down_close: m.limit_down_close,
                limit_up_close: m.limit_up_close,
            })
            .collect(),
    }
}

/// 一天的情绪曲线：全市场日线（涨跌幅限制与涨跌停价由调用方按规则表给）加昨日连板。
#[napi]
pub fn ashare_emotion_day(
    rows: Vec<NativeEmotionBar>,
    loss_ratio: Option<f64>,
    gain_ratio: Option<f64>,
) -> NativeEmotionDay {
    let rows: Vec<emotion::Bar> = rows
        .into_iter()
        .map(|r| emotion::Bar {
            symbol: r.symbol,
            name: r.name,
            board: r.board,
            limit_percent: r.limit_percent,
            limit_up: r.limit_up,
            limit_down: r.limit_down,
            prev_close: r.prev_close,
            high: r.high,
            low: r.low,
            close: r.close,
            prev_streak: r.prev_streak,
        })
        .collect();
    let day = emotion::day(
        &rows,
        loss_ratio.unwrap_or(emotion::DEFAULT_RATIO),
        gain_ratio.unwrap_or(emotion::DEFAULT_RATIO),
    );
    emotion_out(None, day)
}

/// 模拟全市场最后 `keep` 天的情绪曲线，从早到晚。
#[napi]
pub fn sim_ashare_emotion(dates: Vec<String>, keep: u32) -> napi::Result<Vec<NativeEmotionDay>> {
    Ok(crate::ashare::sim::emotion(&dates, keep as usize)?
        .into_iter()
        .map(|(date, day)| emotion_out(Some(date), day))
        .collect())
}

// ---- 事件日历（ashare/events.rs） ----

use crate::ashare::events;

#[napi(object)]
pub struct NativeRawEvent {
    pub kind: String,
    pub symbol: String,
    pub name: String,
    pub date: String,
    pub value: Option<f64>,
    pub unit: Option<String>,
    pub shares: Option<f64>,
    pub ratio: Option<f64>,
    pub bonus: Option<f64>,
    pub period: Option<String>,
    pub detail: Option<String>,
    pub source: String,
}

#[napi(object)]
pub struct NativeEvent {
    pub id: String,
    pub kind: String,
    pub category: String,
    pub symbol: String,
    pub name: String,
    pub date: String,
    pub trade_date: String,
    pub shifted: bool,
    pub group: String,
    pub value: Option<f64>,
    pub unit: Option<String>,
    pub shares: Option<f64>,
    pub ratio: Option<f64>,
    pub tier: Option<String>,
    pub bonus: Option<f64>,
    pub period: Option<String>,
    pub detail: Option<String>,
    pub source: String,
}

/// 事件归一：trading_days 是覆盖窗口（含前后）的上海交易日，从早到晚。
#[napi]
pub fn ashare_events(
    raw: Vec<NativeRawEvent>,
    trading_days: Vec<String>,
    from: String,
    to: String,
    anchor: String,
) -> Vec<NativeEvent> {
    let raw: Vec<events::RawEvent> = raw
        .into_iter()
        .map(|r| events::RawEvent {
            kind: r.kind,
            symbol: r.symbol,
            name: r.name,
            date: r.date,
            value: r.value,
            unit: r.unit,
            shares: r.shares,
            ratio: r.ratio,
            bonus: r.bonus,
            period: r.period,
            detail: r.detail,
            source: r.source,
        })
        .collect();
    let calendar = events::Calendar::new(&trading_days);
    events::normalize(raw, &calendar, &from, &to, &anchor)
        .into_iter()
        .map(|e| NativeEvent {
            id: e.id,
            kind: e.raw.kind,
            category: e.category.to_string(),
            symbol: e.raw.symbol,
            name: e.raw.name,
            date: e.raw.date,
            trade_date: e.trade_date,
            shifted: e.shifted,
            group: e.group.to_string(),
            value: e.raw.value,
            unit: e.raw.unit,
            shares: e.raw.shares,
            ratio: e.raw.ratio,
            tier: e.tier.map(str::to_string),
            bonus: e.raw.bonus,
            period: e.raw.period,
            detail: e.raw.detail,
            source: e.raw.source,
        })
        .collect()
}
// ---- 每日数据汇总与今昨对比（ashare/digest.rs） ----

use crate::ashare::digest;

#[napi(object)]
pub struct NativeDigestTheme {
    pub name: String,
    pub count: Option<f64>,
}

#[napi(object)]
pub struct NativeDigestDay {
    pub date: String,
    pub rising: Option<f64>,
    pub unchanged: Option<f64>,
    pub falling: Option<f64>,
    pub limit_up: Option<f64>,
    pub limit_down: Option<f64>,
    pub broken: Option<f64>,
    pub seal_rate: Option<f64>,
    pub max_streak: Option<f64>,
    pub prev_limit_up_change: Option<f64>,
    pub amount: Option<f64>,
    pub new_high100: Option<f64>,
    pub new_low100: Option<f64>,
    pub sh_change: Option<f64>,
    pub sz_change: Option<f64>,
    pub cyb_change: Option<f64>,
    pub emotion_score: Option<f64>,
    pub themes: Vec<NativeDigestTheme>,
    pub missing: Vec<String>,
    pub broken_rate: Option<f64>,
    pub amount_change: Option<f64>,
}

#[napi(object)]
pub struct NativeCompareItem {
    pub key: String,
    pub kind: String,
    pub higher: String,
    pub today: Option<f64>,
    pub before: Option<f64>,
    pub delta: Option<f64>,
    pub ratio: Option<f64>,
    pub verdict: Option<String>,
}

fn digest_in(d: NativeDigestDay) -> digest::DayInput {
    digest::DayInput {
        date: d.date,
        rising: d.rising,
        unchanged: d.unchanged,
        falling: d.falling,
        limit_up: d.limit_up,
        limit_down: d.limit_down,
        broken: d.broken,
        seal_rate: d.seal_rate,
        max_streak: d.max_streak,
        prev_limit_up_change: d.prev_limit_up_change,
        amount: d.amount,
        new_high100: d.new_high100,
        new_low100: d.new_low100,
        sh_change: d.sh_change,
        sz_change: d.sz_change,
        cyb_change: d.cyb_change,
        emotion_score: d.emotion_score,
        themes: d.themes.into_iter().map(|t| (t.name, t.count)).collect(),
        missing: d.missing,
    }
}

fn digest_out(row: digest::DigestRow) -> NativeDigestDay {
    let d = row.day;
    NativeDigestDay {
        date: d.date,
        rising: d.rising,
        unchanged: d.unchanged,
        falling: d.falling,
        limit_up: d.limit_up,
        limit_down: d.limit_down,
        broken: d.broken,
        seal_rate: d.seal_rate,
        max_streak: d.max_streak,
        prev_limit_up_change: d.prev_limit_up_change,
        amount: d.amount,
        new_high100: d.new_high100,
        new_low100: d.new_low100,
        sh_change: d.sh_change,
        sz_change: d.sz_change,
        cyb_change: d.cyb_change,
        emotion_score: d.emotion_score,
        themes: d
            .themes
            .into_iter()
            .map(|(name, count)| NativeDigestTheme { name, count })
            .collect(),
        missing: d.missing,
        broken_rate: row.broken_rate,
        amount_change: row.amount_change,
    }
}

/// 每日数据汇总：到 end 为止最后 keep 行，从早到晚（多给 end 之前一天算「较前日」）。
#[napi]
pub fn ashare_daily_digest(history: Vec<NativeDigestDay>, end: String, keep: u32) -> Vec<NativeDigestDay> {
    let history: Vec<digest::DayInput> = history.into_iter().map(digest_in).collect();
    digest::rows(&history, &end, keep as usize)
        .into_iter()
        .map(digest_out)
        .collect()
}

/// 今昨对比：history 里到 end 为止的最后两天比 12 项。
#[napi]
pub fn ashare_close_compare(history: Vec<NativeDigestDay>, end: String) -> Vec<NativeCompareItem> {
    let history: Vec<digest::DayInput> = history.into_iter().map(digest_in).collect();
    let rows = digest::rows(&history, &end, 2);
    let (today, before) = match rows.len() {
        0 => (None, None),
        1 => (rows.last(), None),
        _ => (rows.last(), rows.first()),
    };
    digest::compare(today, before)
        .into_iter()
        .map(|item| NativeCompareItem {
            key: item.key.to_string(),
            kind: item.kind.as_str().to_string(),
            higher: match item.higher {
                digest::Higher::Better => "better",
                digest::Higher::Worse => "worse",
                digest::Higher::Neutral => "neutral",
            }
            .to_string(),
            today: item.today,
            before: item.before,
            delta: item.delta,
            ratio: item.ratio,
            verdict: item.verdict.map(|v| v.as_str().to_string()),
        })
        .collect()
}

// ---- 日线基础读数（ashare/basics.rs）：脚本扫描的 N 日涨幅、量比、RSI14 ----

use crate::ashare::basics;

#[napi(object)]
pub struct NativeDailyBasics {
    pub momentum5: Float64Array,
    pub momentum20: Float64Array,
    pub volume_ratio5: Float64Array,
    pub rsi14: Float64Array,
}

/// 一只票一段日线上逐根的基础读数；输入输出都按列，空是 NaN。prevs 是交易所口径的前收（可以全空）。
#[napi]
pub fn ashare_daily_basics(closes: Float64Array, volumes: Float64Array, prevs: Float64Array) -> NativeDailyBasics {
    let (closes, volumes, prevs) = (closes.as_ref(), volumes.as_ref(), prevs.as_ref());
    NativeDailyBasics {
        momentum5: Float64Array::new(basics::momentum(closes, prevs, 5)),
        momentum20: Float64Array::new(basics::momentum(closes, prevs, 20)),
        volume_ratio5: Float64Array::new(basics::volume_ratio(volumes, basics::VOLUME_RATIO_DAYS)),
        rsi14: Float64Array::new(basics::rsi(closes, prevs, basics::RSI_PERIOD)),
    }
}

// ---- 重点资讯的归并与分层（ashare/news.rs） ----

use crate::ashare::news;

#[napi(object)]
pub struct NativeNewsItem {
    pub id: String,
    pub time: f64,
    pub title: String,
    pub summary: String,
    pub flagged: bool,
    pub symbols: Vec<String>,
    pub source: String,
}

#[napi(object)]
pub struct NativeNewsEvent {
    pub id: String,
    pub time: f64,
    pub first_time: f64,
    pub title: String,
    pub summary: String,
    pub symbols: Vec<String>,
    pub sources: Vec<String>,
    pub count: u32,
    pub ids: Vec<String>,
    pub keywords: Vec<String>,
    pub reasons: Vec<String>,
}

/// 快讯与公告归并成一件件的事，新的在前；reasons 是 flagged、regulation、policy 里命中的。
#[napi]
pub fn ashare_key_news(items: Vec<NativeNewsItem>) -> Vec<NativeNewsEvent> {
    let items: Vec<news::Item> = items
        .into_iter()
        .map(|item| news::Item {
            id: item.id,
            time: item.time,
            title: item.title,
            summary: item.summary,
            flagged: item.flagged,
            symbols: item.symbols,
            source: item.source,
        })
        .collect();
    news::key_news(&items)
        .into_iter()
        .map(|event| NativeNewsEvent {
            id: event.id,
            time: event.time,
            first_time: event.first_time,
            title: event.title,
            summary: event.summary,
            symbols: event.symbols,
            sources: event.sources,
            count: event.count,
            ids: event.ids,
            keywords: event.keywords,
            reasons: event.reasons.into_iter().map(String::from).collect(),
        })
        .collect()
}
