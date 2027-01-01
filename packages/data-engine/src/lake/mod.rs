// SPDX-License-Identifier: AGPL-3.0-only
//! 本地湖：Parquet 按 `date=YYYY-MM-DD` 分区，目录是 DuckLake（SQLite 一个文件）。
//!
//! 目录下三样东西：
//! - `catalog.sqlite`：DuckLake 目录库。哪些文件算数只看它，不扫目录（tick-stock-panel 是手写的目录扫描，这里不照）。
//! - `files/`：数据文件，`main/<表>/date=YYYY-MM-DD/ducklake-<uuid>.parquet`（DuckLake 默认的 hive 式布局）。
//! - `staging/`：暂存。先在这里写完整个文件并落盘，再改名进 `files/`，最后在目录库里一次提交。做法照 tick-stock-panel
//!   （MIT，提交 4b2d154，2026-11-30 读）：`backend/app/services/kline_sync.py` 的私有暂存目录（`.daily_sync_staging`，
//!   完整取数后才提交正式分区，启动时清掉过期的暂存）与 `backend/app/tickflow/repository.py` 的 `_atomic_write_parquet`
//!   （写临时文件再改名）。只照做法，代码是自己写的。
//!
//! 中断自愈：进程死在哪一步都不会让读的人看到半天的数——没提交的文件目录库里没有，读不到。
//! 改名之前把目标路径记进意向清单 `pending`；打开湖的时候清掉 `staging/`，并删掉清单里记着、目录库又不认的文件。
//! 一个湖同一时间只许一个实例开着（`lock` 上的文件锁）。
//!
//! 整天替换用 DuckLake 的「重写数据文件」提交（旧文件在新快照里失效、新文件生效，一个事务）。它在规范里是给合并小文件用的，
//! 语义上是「内容不变」；我们拿它当整天覆盖用。已知的后果（ducklake-storage 0.2.0 实测）：目录库里表的 `record_count` 不跟着变、
//! 换上来的文件 `row_id_start` 是空的；我们自己不读这两样，别的读方（DuckDB）会不会受影响没验过。旧文件在下次打开湖时清掉，
//! 所以换过的日子做不了时间旅行。要改成规范里的「删除加追加」见 #2499 的评论。

mod catalog;
mod write;

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use polars::prelude::*;

use crate::error::{EngineError, Result, broken, invalid};
use crate::schema::{self, DATE_COLUMN, SYMBOL_COLUMN, TableDef};
use crate::storage::{AppendOutcome, ScanRequest, Storage, valid_day};
use catalog::Catalog;

const CATALOG_FILE: &str = "catalog.sqlite";
const FILES_DIR: &str = "files";
const STAGING_DIR: &str = "staging";
const LOCK_FILE: &str = "lock";
const PENDING_FILE: &str = "pending";

pub struct LocalLake {
    root: PathBuf,
    catalog: Catalog,
    /// 同一个进程里一次只有一个写；读不用等它（目录库的提交是原子的，被换掉的文件留到下次打开才删）。
    writing: Mutex<()>,
    /// 整个湖的独占锁（操作系统的文件锁），拿着它直到湖关掉。
    _lock: fs::File,
}

impl LocalLake {
    /// 打开（没有就建）一个湖。`root` 是服务数据目录下的 `data/lake/`。
    ///
    /// 一个湖同一时间只许一个实例开着（`lock` 文件上的独占锁）：打开时要清上次没写完的东西、删被换掉的旧文件，
    /// 这些只有在没有别人读写时才安全。拿不到锁就报错，不等、不抢。
    pub fn open(root: impl AsRef<Path>) -> Result<Self> {
        let root = root.as_ref().to_path_buf();
        fs::create_dir_all(root.join(FILES_DIR))?;
        let lock = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(root.join(LOCK_FILE))?;
        if lock.try_lock().is_err() {
            return broken(format!(
                "湖 {} 已经被另一个实例或进程开着，不能再开一次",
                root.display()
            ));
        }
        let staging = root.join(STAGING_DIR);
        // 上次没写完的暂存文件：谁也没引用它，直接清掉。
        if staging.exists() {
            fs::remove_dir_all(&staging)?;
        }
        fs::create_dir_all(&staging)?;
        let catalog = Catalog::open(&root.join(CATALOG_FILE), &root.join(FILES_DIR))?;
        let lake = Self {
            root,
            catalog,
            writing: Mutex::new(()),
            _lock: lock,
        };
        lake.recover()?;
        Ok(lake)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn files_dir(&self) -> PathBuf {
        self.root.join(FILES_DIR)
    }

    fn pending_file(&self) -> PathBuf {
        self.root.join(PENDING_FILE)
    }

    /// 打开时收拾上次留下的：
    /// - 被整天替换换掉的旧文件（让旧快照过期后删）。只在这里删、不在写的时候删：写的时候可能还有人照着旧快照在读。
    /// - 「改名进了分区目录、没来得及提交」的文件。只删意向清单（`pending`）里记着、目录库又不认的；
    ///   不按「目录库不认就删」扫目录——目录库丢了或被换成旧备份时，那样会把还能救回来的数据全删掉。
    fn recover(&self) -> Result<()> {
        self.catalog.drop_retired_files(&self.files_dir())?;
        let pending = match fs::read_to_string(self.pending_file()) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.into()),
        };
        let known = self.catalog.all_live_paths()?;
        for relative in pending.lines().map(str::trim).filter(|line| !line.is_empty()) {
            let ours = relative
                .rsplit('/')
                .next()
                .is_some_and(|name| name.starts_with(write::FILE_PREFIX));
            if ours && !relative.split('/').any(|part| part == "..") && !known.contains(relative) {
                let _ = fs::remove_file(self.files_dir().join(relative));
            }
        }
        fs::remove_file(self.pending_file())?;
        Ok(())
    }

    /// 改名之前先把目标路径记进意向清单并落盘：进程死在改名与提交之间，重开时照着它删。
    fn note_pending(&self, relative: &str) -> Result<()> {
        let mut file = fs::File::create(self.pending_file())?;
        file.write_all(relative.as_bytes())?;
        file.sync_all()?;
        Ok(())
    }

    fn table(&self, name: &str) -> Result<&'static TableDef> {
        schema::table(name).ok_or_else(|| EngineError::Invalid(format!("没有这张表：{name}")))
    }
}

impl Storage for LocalLake {
    fn scan(&self, table: &str, request: &ScanRequest) -> Result<LazyFrame> {
        let def = self.table(table)?;
        for day in [&request.from, &request.to].into_iter().flatten() {
            if !valid_day(day) {
                return invalid(format!("日期要写成 YYYY-MM-DD：{day}"));
            }
        }
        for (index, column) in request.columns.iter().enumerate() {
            if request.columns[..index].contains(column) {
                return invalid(format!("列写重了：{column}"));
            }
            if def.column(column).is_none() {
                return invalid(format!("表 {table} 没有这一列：{column}"));
            }
        }
        let table_schema = polars_schema(def);
        let paths: Vec<PathBuf> = match self.catalog.find_table(def)? {
            // 表还没建过 = 一天都没写过。
            None => Vec::new(),
            Some(handle) => {
                let mut files = self.catalog.live_files(&handle)?;
                // 文件按交易日从早到晚读，每个文件里按代码排好了（写的时候排的），所以读出来的行就是先日期后代码，
                // 不用再排一遍（一年全市场一百多万行，排序比读还贵）。整天替换过的日子文件号靠后，所以要按日子排而不是按文件号。
                files.sort_by(|a, b| a.day.cmp(&b.day));
                files
                    .into_iter()
                    .filter(|file| {
                        request.from.as_deref().is_none_or(|from| file.day.as_str() >= from)
                            && request.to.as_deref().is_none_or(|to| file.day.as_str() <= to)
                    })
                    .map(|file| self.files_dir().join(file.relative_path))
                    .collect()
            }
        };
        let mut frame = if paths.is_empty() {
            DataFrame::empty_with_schema(&table_schema).lazy()
        } else {
            let args = ScanArgsParquet {
                schema: Some(Arc::new(table_schema)),
                ..Default::default()
            };
            LazyFrame::scan_parquet_files(
                paths
                    .iter()
                    .map(|path| PlRefPath::new(path.to_string_lossy()))
                    .collect(),
                args,
            )?
        };
        if let Some(symbols) = &request.symbols {
            let wanted = Series::new(SYMBOL_COLUMN.into(), symbols.as_slice());
            frame = frame.filter(col(SYMBOL_COLUMN).is_in(lit(wanted).implode(false), false));
        }
        if !request.columns.is_empty() {
            frame = frame.select(
                request
                    .columns
                    .iter()
                    .map(|name| col(name.as_str()))
                    .collect::<Vec<_>>(),
            );
        }
        Ok(frame)
    }

    fn append(&self, table: &str, day: &str, frame: DataFrame) -> Result<AppendOutcome> {
        let def = self.table(table)?;
        if !valid_day(day) {
            return invalid(format!("日期要写成 YYYY-MM-DD：{day}"));
        }
        let mut frame = write::conform(def, day, frame)?;
        let rows = frame.height();
        // 整个写入（含建表）串行：目录库的提交按「我看到的最新快照」做乐观检查，自己跟自己撞没有意义。
        let _guard = self.writing.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let handle = self.catalog.ensure_table(def)?;
        let staged = write::write_staged(&self.root.join(STAGING_DIR), &handle, &mut frame)?;
        let relative = handle.relative_path(day, &staged.file_name);
        let target = self.files_dir().join(&relative);
        let Some(directory) = target.parent() else {
            return broken(format!("数据文件路径缺少父目录：{}", target.display()));
        };
        fs::create_dir_all(directory)?;
        self.note_pending(&relative)?;
        fs::rename(&staged.path, &target)?;
        // 目录项也落盘再提交：否则断电后可能是「目录库提交了、改名没落盘」，目录库指着不存在的文件。
        sync_dir(directory)?;
        if let Some(parent) = directory.parent() {
            sync_dir(parent)?;
        }
        let replaced = match self.catalog.commit_day(&handle, day, &relative, &staged) {
            Ok(replaced) => replaced,
            Err(error) => {
                // 没提交成：这个文件目录库不认，删掉，旧的那一天原样还在。
                let _ = fs::remove_file(&target);
                let _ = fs::remove_file(self.pending_file());
                return Err(error);
            }
        };
        // 提交了：清单里这一条不用留。删不掉也不要紧，重开时目录库认这个文件，不会删它。
        let _ = fs::remove_file(self.pending_file());
        // 被换掉的旧文件不在这里删：可能还有人照着旧快照在读，留到下次打开（`recover`）。
        Ok(AppendOutcome { rows, replaced })
    }

    fn days(&self, table: &str) -> Result<Vec<String>> {
        let def = self.table(table)?;
        let Some(handle) = self.catalog.find_table(def)? else {
            return Ok(Vec::new());
        };
        let mut days: Vec<String> = self
            .catalog
            .live_files(&handle)?
            .into_iter()
            .map(|file| file.day)
            .collect();
        days.sort();
        days.dedup();
        Ok(days)
    }
}

pub(crate) fn polars_schema(def: &TableDef) -> Schema {
    Schema::from_iter(
        def.columns
            .iter()
            .map(|column| Field::new(column.name.into(), column.kind.polars())),
    )
}

pub(crate) const PARTITION_COLUMN: &str = DATE_COLUMN;

/// 把目录本身落盘（新建的文件、改名在目录里的那一项）。Windows 上目录打不开来 fsync，那边由文件系统的日志保证。
fn sync_dir(directory: &Path) -> Result<()> {
    #[cfg(unix)]
    fs::File::open(directory)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = directory;
    Ok(())
}
