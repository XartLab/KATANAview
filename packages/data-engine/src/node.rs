// SPDX-License-Identifier: AGPL-3.0-only
//! Node 绑定（napi）。服务是 Node 进程，直接加载这个原生模块调用，不另起进程、不走 HTTP（#2499「Rust 怎么进服务」）。
//!
//! 过界的数据是按列的：文字列是字符串数组，数字列是 `Float64Array`。数字列里的空在 JS 这边是 NaN（进来的 NaN 也当空），
//! 日期是 `YYYY-MM-DD` 的字符串，整数列（毫秒时间戳）也走 `Float64Array`（2^53 以内不丢精度）。
//! 干活都在 libuv 的线程池里（`AsyncTask`），不占 JS 线程。

use std::sync::Arc;

use napi::bindgen_prelude::{AsyncTask, Buffer, Float64Array, Int32Array};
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
    /// 关掉以后是 `None`。
    inner: Holder,
}

type Holder = Arc<std::sync::Mutex<Option<Arc<LocalLake>>>>;

/// 取出开着的湖；已经关了就报错（湖的状态，不是调用方给错了东西）。
fn held(holder: &Holder) -> crate::Result<Arc<LocalLake>> {
    holder
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
        .ok_or_else(|| EngineError::Lake("湖已经关了".into()))
}

#[napi]
impl NativeLake {
    /// 打开（没有就建）目录 `dir` 下的湖。会清掉上次没写完的东西，所以是同步的、只在启动时调一次。
    #[napi(factory)]
    pub fn open(dir: String) -> napi::Result<NativeLake> {
        Ok(NativeLake {
            inner: Arc::new(std::sync::Mutex::new(Some(Arc::new(LocalLake::open(dir)?)))),
        })
    }

    /// 关掉湖、放开它的独占锁。正在跑的读写照样跑完（它们各自拿着湖），之后再调读写会报错。
    /// 进程退出时锁自己会放；要在进程里再开同一个湖、或要删它的目录（Windows 上开着删不掉）时才用得着。
    #[napi]
    pub fn close(&self) {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
    }

    #[napi]
    pub fn days(&self, table: String) -> AsyncTask<Job<Vec<String>, Vec<String>>> {
        let holder = self.inner.clone();
        job(move || held(&holder)?.days(&table), |days| days)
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
        let holder = self.inner.clone();
        Ok(job(
            move || {
                held(&holder)?
                    .append(&table, &day, frame)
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
        let holder = self.inner.clone();
        let (wanted, request) = scan_request(options);
        job(
            move || plain_columns(&sorted_scan(&*held(&holder)?, &table, &wanted, &request)?),
            |columns| columns.into_iter().map(|column| column.0.into()).collect(),
        )
    }

    /// 同 `scan`，但整块按 Arrow IPC 流给（一个 Buffer）。过界只是一次内存拷贝，行再多也不逐个造 JS 的值；
    /// 读的那一头用任何 Arrow 的实现解（apache-arrow、DuckDB、Polars），也可以原样转发出去。
    #[napi]
    pub fn scan_arrow(&self, table: String, options: NativeScanOptions) -> AsyncTask<Job<Vec<u8>, Buffer>> {
        let holder = self.inner.clone();
        let (wanted, request) = scan_request(options);
        job(
            move || {
                let mut frame = sorted_scan(&*held(&holder)?, &table, &wanted, &request)?;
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
