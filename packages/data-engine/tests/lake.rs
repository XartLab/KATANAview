// SPDX-License-Identifier: AGPL-3.0-only
//! 本地湖的行为：写一天、读回来、筛选、整天替换、调用方给错东西、中断后重开、整个目录搬家。

use std::fs;
use std::path::{Path, PathBuf};

use katana_data_engine::{EngineError, LocalLake, ScanRequest, Storage};
use polars::prelude::*;

const TABLE: &str = "daily_raw";

/// 一天的小样本：每只票的收盘 = base + 序号，别的价跟着收盘走。
fn day_frame(symbols: &[&str], base: f64) -> DataFrame {
    let closes: Vec<f64> = (0..symbols.len()).map(|index| base + index as f64).collect();
    let column = |name: &str, offset: f64| {
        Column::new(
            name.into(),
            closes.iter().map(|close| close + offset).collect::<Vec<_>>(),
        )
    };
    DataFrame::new_infer_height(vec![
        Column::new("symbol".into(), symbols),
        Column::new(
            "name".into(),
            symbols.iter().map(|symbol| format!("票{symbol}")).collect::<Vec<_>>(),
        ),
        column("open", -0.5),
        column("high", 1.0),
        column("low", -1.0),
        column("close", 0.0),
        column("prev_close", -0.25),
        Column::new("volume".into(), vec![1_000.0; symbols.len()]),
        Column::new("amount".into(), vec![10_000.0; symbols.len()]),
        Column::new("source".into(), vec!["test"; symbols.len()]),
        Column::new("as_of".into(), vec![1_764_486_000_000_i64; symbols.len()]),
        Column::new("available_at".into(), vec![1_764_495_000_000_i64; symbols.len()]),
    ])
    .unwrap()
}

/// 不另外排序：行序（先日期后代码）是存储接口自己保证的，下面的断言都靠它。
fn collect(lake: &LocalLake, request: ScanRequest) -> DataFrame {
    lake.scan(TABLE, &request).unwrap().collect().unwrap()
}

fn closes(frame: &DataFrame) -> Vec<f64> {
    frame.column("close").unwrap().f64().unwrap().iter().flatten().collect()
}

fn symbols(frame: &DataFrame) -> Vec<String> {
    frame
        .column("symbol")
        .unwrap()
        .str()
        .unwrap()
        .iter()
        .flatten()
        .map(str::to_string)
        .collect()
}

fn parquet_files(root: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                stack.push(path);
            } else if path.extension().is_some_and(|ext| ext == "parquet") {
                found.push(path);
            }
        }
    }
    found.sort();
    found
}

fn invalid(result: Result<impl std::fmt::Debug, EngineError>) -> String {
    match result {
        Err(EngineError::Invalid(message)) => message,
        other => panic!("应该报调用方的错，实际是 {other:?}"),
    }
}

#[test]
fn 空湖没有日子_读出来是零行但列齐() {
    let dir = tempfile::tempdir().unwrap();
    let lake = LocalLake::open(dir.path()).unwrap();
    assert_eq!(lake.days(TABLE).unwrap(), Vec::<String>::new());
    let frame = collect(&lake, ScanRequest::default());
    assert_eq!(frame.height(), 0);
    assert_eq!(frame.width(), 14);
}

#[test]
fn 写一天读回来_值与类型都对() {
    let dir = tempfile::tempdir().unwrap();
    let lake = LocalLake::open(dir.path()).unwrap();
    let outcome = lake
        .append(TABLE, "2026-11-27", day_frame(&["600000.XSHG", "000001.XSHE"], 10.0))
        .unwrap();
    assert_eq!((outcome.rows, outcome.replaced), (2, false));
    assert_eq!(lake.days(TABLE).unwrap(), ["2026-11-27"]);

    let frame = collect(&lake, ScanRequest::default());
    // 存的时候按代码排了序。
    assert_eq!(symbols(&frame), ["000001.XSHE", "600000.XSHG"]);
    assert_eq!(closes(&frame), [11.0, 10.0]);
    assert_eq!(frame.column("date").unwrap().dtype(), &DataType::Date);
    assert_eq!(
        frame
            .column("date")
            .unwrap()
            .cast(&DataType::Int32)
            .unwrap()
            .i32()
            .unwrap()
            .get(0),
        Some(20_784)
    );
    assert_eq!(
        frame.column("as_of").unwrap().i64().unwrap().get(0),
        Some(1_764_486_000_000)
    );
    // 没给的可空列是空，不是 0 也不是空串。
    assert_eq!(frame.column("connector_version").unwrap().null_count(), 2);
    // 文件在分区目录里。
    let root = dir.path().join("files");
    let files = parquet_files(&root);
    assert_eq!(files.len(), 1);
    let partition = root.join("main").join("daily_raw").join("date=2026-11-27");
    assert_eq!(files[0].parent(), Some(partition.as_path()));
    assert!(
        files[0]
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with("ducklake-")),
        "{files:?}"
    );
}

#[test]
fn 日期范围_代码_列的筛选() {
    let dir = tempfile::tempdir().unwrap();
    let lake = LocalLake::open(dir.path()).unwrap();
    let universe = ["000001.XSHE", "600000.XSHG", "830799.BJSE"];
    for (day, base) in [("2026-11-25", 10.0), ("2026-11-26", 20.0), ("2026-11-27", 30.0)] {
        lake.append(TABLE, day, day_frame(&universe, base)).unwrap();
    }
    // 600000 在 26 日停牌：那天没有它这一行。
    lake.append(TABLE, "2026-11-26", day_frame(&["000001.XSHE", "830799.BJSE"], 20.0))
        .unwrap();
    assert_eq!(lake.days(TABLE).unwrap(), ["2026-11-25", "2026-11-26", "2026-11-27"]);

    let ranged = collect(
        &lake,
        ScanRequest {
            from: Some("2026-11-26".into()),
            to: Some("2026-11-27".into()),
            ..Default::default()
        },
    );
    assert_eq!(ranged.height(), 5);

    let one = collect(
        &lake,
        ScanRequest {
            symbols: Some(vec!["600000.XSHG".into()]),
            ..Default::default()
        },
    );
    // 停牌那天没有行，不补 0、不拿前一天顶。
    assert_eq!(closes(&one), [11.0, 31.0]);

    let narrow = collect(
        &lake,
        ScanRequest {
            columns: vec!["symbol".into(), "date".into(), "close".into()],
            to: Some("2026-11-25".into()),
            ..Default::default()
        },
    );
    assert_eq!(narrow.get_column_names(), ["symbol", "date", "close"]);
    assert_eq!(narrow.height(), 3);

    let nobody = collect(
        &lake,
        ScanRequest {
            symbols: Some(vec![]),
            ..Default::default()
        },
    );
    assert_eq!(nobody.height(), 0);
    let before = collect(
        &lake,
        ScanRequest {
            to: Some("2026-11-01".into()),
            ..Default::default()
        },
    );
    assert_eq!(before.height(), 0);
}

#[test]
fn 同一天再写是整天替换_旧文件留到重开时删() {
    let dir = tempfile::tempdir().unwrap();
    let lake = LocalLake::open(dir.path()).unwrap();
    lake.append(TABLE, "2026-11-26", day_frame(&["000001.XSHE"], 5.0))
        .unwrap();
    lake.append(TABLE, "2026-11-27", day_frame(&["000001.XSHE", "600000.XSHG"], 10.0))
        .unwrap();
    let before = parquet_files(&dir.path().join("files"));
    // 替换之前拿到的惰性帧：照的是旧文件。
    let old_view = lake.scan(TABLE, &ScanRequest::default()).unwrap();

    let outcome = lake
        .append(TABLE, "2026-11-27", day_frame(&["600000.XSHG"], 99.0))
        .unwrap();
    assert_eq!((outcome.rows, outcome.replaced), (1, true));

    let frame = collect(&lake, ScanRequest::default());
    assert_eq!(symbols(&frame), ["000001.XSHE", "600000.XSHG"]);
    assert_eq!(closes(&frame), [5.0, 99.0]);
    assert_eq!(lake.days(TABLE).unwrap(), ["2026-11-26", "2026-11-27"]);
    // 旧文件还在：替换前开始的读照样读得完，读到的是替换前那一份。
    assert_eq!(parquet_files(&dir.path().join("files")).len(), 3);
    assert_eq!(old_view.collect().unwrap().height(), 3);

    drop(lake);
    let lake = LocalLake::open(dir.path()).unwrap();
    let after = parquet_files(&dir.path().join("files"));
    assert_eq!(after.len(), 2, "重开时旧的那一天的文件应该删了：{after:?}");
    assert!(after.contains(&before[0]) && !after.contains(&before[1]));
    assert_eq!(closes(&collect(&lake, ScanRequest::default())), [5.0, 99.0]);
}

#[test]
fn 行序是先日期后代码_换过的日子也不乱() {
    let dir = tempfile::tempdir().unwrap();
    let lake = LocalLake::open(dir.path()).unwrap();
    // 故意倒着写、代码也倒着给。
    lake.append(TABLE, "2026-11-27", day_frame(&["600000.XSHG", "000001.XSHE"], 30.0))
        .unwrap();
    lake.append(TABLE, "2026-11-25", day_frame(&["600000.XSHG", "000001.XSHE"], 10.0))
        .unwrap();
    lake.append(TABLE, "2026-11-26", day_frame(&["600000.XSHG", "000001.XSHE"], 20.0))
        .unwrap();
    // 换掉最早的一天：它的文件号变成最靠后的。
    lake.append(TABLE, "2026-11-25", day_frame(&["600000.XSHG", "000001.XSHE"], 50.0))
        .unwrap();
    let frame = collect(&lake, ScanRequest::default());
    assert_eq!(closes(&frame), [51.0, 50.0, 21.0, 20.0, 31.0, 30.0]);
    assert_eq!(symbols(&frame)[..2], ["000001.XSHE", "600000.XSHG"]);
    // 只要一列、带筛选，行序不变。
    let narrow = collect(
        &lake,
        ScanRequest {
            columns: vec!["close".into()],
            from: Some("2026-11-26".into()),
            ..Default::default()
        },
    );
    assert_eq!(closes(&narrow), [21.0, 20.0, 31.0, 30.0]);
}

#[test]
fn 调用方给错东西就报错_湖里不变() {
    let dir = tempfile::tempdir().unwrap();
    let lake = LocalLake::open(dir.path()).unwrap();
    lake.append(TABLE, "2026-11-27", day_frame(&["000001.XSHE"], 10.0))
        .unwrap();

    assert!(invalid(lake.append("nope", "2026-11-27", day_frame(&["000001.XSHE"], 1.0))).contains("没有这张表"));
    assert!(invalid(lake.append(TABLE, "2026-02-30", day_frame(&["000001.XSHE"], 1.0))).contains("YYYY-MM-DD"));
    assert!(invalid(lake.append(TABLE, "2026-11-27", day_frame(&[], 1.0))).contains("一行都没有"));
    assert!(
        invalid(lake.append(TABLE, "2026-11-27", day_frame(&["000001.XSHE", "000001.XSHE"], 1.0)))
            .contains("重复的代码")
    );

    let mut extra = day_frame(&["000001.XSHE"], 1.0);
    extra.with_column(Column::new("oops".into(), [1.0])).unwrap();
    assert!(invalid(lake.append(TABLE, "2026-11-27", extra)).contains("没有这一列：oops"));

    let missing = day_frame(&["000001.XSHE"], 1.0).drop("source").unwrap();
    assert!(invalid(lake.append(TABLE, "2026-11-27", missing)).contains("缺少必填的列：source"));

    // 日期列给了、但不是这一天。
    let mut wrong_day = day_frame(&["000001.XSHE"], 1.0);
    wrong_day
        .with_column(Column::new("date".into(), [20_000_i32]).cast(&DataType::Date).unwrap())
        .unwrap();
    assert!(invalid(lake.append(TABLE, "2026-11-27", wrong_day)).contains("日期不是 2026-11-27"));

    assert!(
        invalid(
            lake.scan(
                TABLE,
                &ScanRequest {
                    columns: vec!["oops".into()],
                    ..Default::default()
                }
            )
            .map(|_| ())
        )
        .contains("没有这一列")
    );
    assert!(
        invalid(
            lake.scan(
                TABLE,
                &ScanRequest {
                    from: Some("11-27".into()),
                    ..Default::default()
                }
            )
            .map(|_| ())
        )
        .contains("YYYY-MM-DD")
    );

    // 上面全失败了：湖里还是最初那一行，文件也只有一个。
    assert_eq!(closes(&collect(&lake, ScanRequest::default())), [10.0]);
    assert_eq!(parquet_files(dir.path()).len(), 1);
}

#[test]
fn 中断后重开_半截的东西清掉_提交过的完好() {
    let dir = tempfile::tempdir().unwrap();
    {
        let lake = LocalLake::open(dir.path()).unwrap();
        lake.append(TABLE, "2026-11-26", day_frame(&["000001.XSHE"], 10.0))
            .unwrap();
        lake.append(TABLE, "2026-11-27", day_frame(&["000001.XSHE"], 20.0))
            .unwrap();
    }
    let good = parquet_files(&dir.path().join("files"));
    // 进程死在「暂存写了一半」：staging 里留着半个文件。
    fs::write(dir.path().join("staging/ducklake-half.parquet"), b"PAR1 half").unwrap();
    // 进程死在「改名进了分区目录、还没提交」：意向清单里记着它，目录库不认它。
    let orphan = dir
        .path()
        .join("files/main/daily_raw/date=2026-11-28/ducklake-orphan.parquet");
    fs::create_dir_all(orphan.parent().unwrap()).unwrap();
    fs::copy(&good[1], &orphan).unwrap();
    fs::write(
        dir.path().join("pending"),
        "main/daily_raw/date=2026-11-28/ducklake-orphan.parquet",
    )
    .unwrap();

    let lake = LocalLake::open(dir.path()).unwrap();
    assert_eq!(parquet_files(dir.path()), good, "孤儿与半截文件都该清掉，提交过的不动");
    assert!(!dir.path().join("pending").exists());
    // 没提交的那一天不算有数。
    assert_eq!(lake.days(TABLE).unwrap(), ["2026-11-26", "2026-11-27"]);
    assert_eq!(closes(&collect(&lake, ScanRequest::default())), [10.0, 20.0]);
    // 重开之后还能接着写。
    lake.append(TABLE, "2026-11-28", day_frame(&["000001.XSHE"], 30.0))
        .unwrap();
    assert_eq!(closes(&collect(&lake, ScanRequest::default())), [10.0, 20.0, 30.0]);
    assert!(!dir.path().join("pending").exists(), "提交之后意向清单应该清掉");
}

#[test]
fn 意向清单里记着的文件已经提交了_重开不删() {
    // 进程死在「提交了、还没清意向清单」。
    let dir = tempfile::tempdir().unwrap();
    {
        let lake = LocalLake::open(dir.path()).unwrap();
        lake.append(TABLE, "2026-11-27", day_frame(&["000001.XSHE"], 20.0))
            .unwrap();
    }
    let good = parquet_files(&dir.path().join("files"));
    let relative = good[0]
        .strip_prefix(dir.path().join("files"))
        .unwrap()
        .to_string_lossy()
        .replace('\\', "/");
    fs::write(dir.path().join("pending"), relative).unwrap();
    let lake = LocalLake::open(dir.path()).unwrap();
    assert_eq!(parquet_files(dir.path()), good);
    assert_eq!(closes(&collect(&lake, ScanRequest::default())), [20.0]);
}

#[test]
fn 目录库丢了重开_数据文件一个不删() {
    let dir = tempfile::tempdir().unwrap();
    {
        let lake = LocalLake::open(dir.path()).unwrap();
        lake.append(TABLE, "2026-11-26", day_frame(&["000001.XSHE"], 10.0))
            .unwrap();
        lake.append(TABLE, "2026-11-27", day_frame(&["000001.XSHE"], 20.0))
            .unwrap();
    }
    let good = parquet_files(&dir.path().join("files"));
    fs::remove_file(dir.path().join("catalog.sqlite")).unwrap();
    // 目录库不认的、不是我们清单里的文件（别的工具在湖里建的表）也不碰。
    let foreign = dir.path().join("files/main/other/ducklake-foreign.parquet");
    fs::create_dir_all(foreign.parent().unwrap()).unwrap();
    fs::copy(&good[0], &foreign).unwrap();

    let lake = LocalLake::open(dir.path()).unwrap();
    // 新的目录库是空的：不算有数，但文件都还在，能救回来。
    assert_eq!(lake.days(TABLE).unwrap(), Vec::<String>::new());
    assert_eq!(parquet_files(dir.path()).len(), 3);
}

#[test]
fn 只建了表还没分区_读的人当作还没有这张表() {
    // `ensure_table` 是建表、分区两次提交：进程死在中间，重开后读不该报错。这里直接在目录库里造出「有表、没分区」。
    let dir = tempfile::tempdir().unwrap();
    {
        let lake = LocalLake::open(dir.path()).unwrap();
        lake.append(TABLE, "2026-11-27", day_frame(&["000001.XSHE"], 20.0))
            .unwrap();
    }
    // 另起一个湖：只建表不分区的状态用「空湖 + 手工建表」造。
    let other = tempfile::tempdir().unwrap();
    drop(LocalLake::open(other.path()).unwrap());
    use ducklake_storage::{CatalogBackend, CreateTableColumn, CreateTableCommit, sqlite::SqliteCatalog};
    let runtime = tokio::runtime::Builder::new_current_thread().build().unwrap();
    runtime
        .block_on(
            SqliteCatalog::new(other.path().join("catalog.sqlite")).commit_create_table(CreateTableCommit {
                schema_name: "main".into(),
                table_name: TABLE.into(),
                columns: katana_data_engine::DAILY_RAW
                    .columns
                    .iter()
                    .enumerate()
                    .map(|(index, column)| CreateTableColumn {
                        column_id: ducklake_catalog::ColumnId(index as i64 + 1),
                        column_order: index as i64 + 1,
                        column_name: column.name.into(),
                        column_type: column.kind.ducklake().into(),
                        nulls_allowed: column.nullable,
                        parent_column: None,
                    })
                    .collect(),
                commit_message: "half".into(),
            }),
        )
        .unwrap();
    let lake = LocalLake::open(other.path()).unwrap();
    assert_eq!(lake.days(TABLE).unwrap(), Vec::<String>::new());
    assert_eq!(collect(&lake, ScanRequest::default()).height(), 0);
    // 下一次写把分区补上，照常能用。
    lake.append(TABLE, "2026-11-27", day_frame(&["000001.XSHE"], 20.0))
        .unwrap();
    assert_eq!(closes(&collect(&lake, ScanRequest::default())), [20.0]);
}

#[test]
fn 一个湖同时只许开一个实例() {
    let dir = tempfile::tempdir().unwrap();
    let first = LocalLake::open(dir.path()).unwrap();
    first
        .append(TABLE, "2026-11-27", day_frame(&["000001.XSHE"], 20.0))
        .unwrap();
    match LocalLake::open(dir.path()) {
        Err(EngineError::Lake(message)) => assert!(message.contains("已经被另一个实例或进程开着"), "{message}"),
        other => panic!("第二次打开应该被拒，实际是 {:?}", other.map(|_| ())),
    }
    // 被拒的那次打开什么都没动。
    assert_eq!(closes(&collect(&first, ScanRequest::default())), [20.0]);
    drop(first);
    assert_eq!(
        LocalLake::open(dir.path()).unwrap().days(TABLE).unwrap(),
        ["2026-11-27"]
    );
}

#[test]
fn 一边整天替换一边读_读的人每次都看到完整的两天() {
    let dir = tempfile::tempdir().unwrap();
    let lake = std::sync::Arc::new(LocalLake::open(dir.path()).unwrap());
    lake.append(TABLE, "2026-11-26", day_frame(&["000001.XSHE", "600000.XSHG"], 10.0))
        .unwrap();
    lake.append(TABLE, "2026-11-27", day_frame(&["000001.XSHE", "600000.XSHG"], 20.0))
        .unwrap();
    let writer = {
        let lake = lake.clone();
        std::thread::spawn(move || {
            for round in 0..40 {
                lake.append(
                    TABLE,
                    "2026-11-27",
                    day_frame(&["000001.XSHE", "600000.XSHG"], 100.0 + round as f64),
                )
                .unwrap();
            }
        })
    };
    let mut reads = 0;
    while !writer.is_finished() || reads < 50 {
        assert_eq!(lake.days(TABLE).unwrap(), ["2026-11-26", "2026-11-27"]);
        let frame = collect(&lake, ScanRequest::default());
        assert_eq!(frame.height(), 4, "读到了半天或少了一天");
        // 27 日的两行来自同一次写入：两只票的收盘差 1。
        let values = closes(&frame);
        assert_eq!(values[3] - values[2], 1.0);
        reads += 1;
    }
    writer.join().unwrap();
    assert_eq!(closes(&collect(&lake, ScanRequest::default()))[2..], [139.0, 140.0]);
}

#[test]
fn 整个目录搬走以后照样读写() {
    let first = tempfile::tempdir().unwrap();
    {
        let lake = LocalLake::open(first.path().join("lake")).unwrap();
        lake.append(TABLE, "2026-11-27", day_frame(&["000001.XSHE"], 10.0))
            .unwrap();
    }
    let second = tempfile::tempdir().unwrap();
    fs::rename(first.path().join("lake"), second.path().join("moved")).unwrap();
    let lake = LocalLake::open(second.path().join("moved")).unwrap();
    assert_eq!(closes(&collect(&lake, ScanRequest::default())), [10.0]);
    lake.append(TABLE, "2026-11-27", day_frame(&["000001.XSHE"], 11.0))
        .unwrap();
    lake.append(TABLE, "2026-11-28", day_frame(&["000001.XSHE"], 12.0))
        .unwrap();
    assert_eq!(closes(&collect(&lake, ScanRequest::default())), [11.0, 12.0]);
    drop(lake);
    // 搬家后被换掉的旧文件也删得掉（按相对路径找，不读目录库里记的旧位置）。
    let lake = LocalLake::open(second.path().join("moved")).unwrap();
    assert_eq!(parquet_files(second.path()).len(), 2);
    assert_eq!(closes(&collect(&lake, ScanRequest::default())), [11.0, 12.0]);
}
