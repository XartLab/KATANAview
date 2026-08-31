use crate::{DataMode, DataStatus, Provenance};

pub const FIXTURE_CLOCK_MS: i64 = 500;

#[derive(Clone, Debug, PartialEq)]
pub struct DataFrame<T> {
    pub sequence: u64,
    pub clock_ms: i64,
    pub records: T,
    pub status: DataStatus,
}

type Subscriber<T> = Box<dyn FnMut(&DataFrame<T>)>;

/// Deterministic fixture/replay stream. It never upgrades fixture frames to LIVE.
pub struct DataFeed<T> {
    frames: Vec<T>,
    cursor: usize,
    sequence: u64,
    clock_ms: i64,
    playing: bool,
    mode: DataMode,
    source: String,
    subscribers: Vec<Subscriber<T>>,
}
impl<T: Clone> DataFeed<T> {
    pub fn fixture(frames: Vec<T>, start_ms: i64, source: impl Into<String>) -> Self {
        Self {
            frames,
            cursor: 0,
            sequence: 0,
            clock_ms: start_ms,
            playing: true,
            mode: DataMode::Fixture,
            source: source.into(),
            subscribers: Vec::new(),
        }
    }
    pub fn subscribe<F>(&mut self, callback: F)
    where
        F: FnMut(&DataFrame<T>) + 'static,
    {
        self.subscribers.push(Box::new(callback));
    }
    pub fn mode(&self) -> DataMode {
        self.mode
    }
    pub fn playing(&self) -> bool {
        self.playing
    }
    pub fn sequence(&self) -> u64 {
        self.sequence
    }
    pub fn clock_ms(&self) -> i64 {
        self.clock_ms
    }
    pub fn enter_replay(&mut self) {
        self.mode = DataMode::Replay;
        self.playing = false;
    }
    pub fn exit_replay(&mut self) {
        self.mode = DataMode::Fixture;
        self.playing = true;
    }
    pub fn pause(&mut self) {
        if self.mode == DataMode::Replay {
            self.playing = false;
        }
    }
    pub fn play(&mut self) {
        if self.mode == DataMode::Replay {
            self.playing = true;
        }
    }
    pub fn step(&mut self) -> Option<DataFrame<T>> {
        if self.mode == DataMode::Replay && !self.playing {
            return None;
        }
        self.emit()
    }
    pub fn replay_step(&mut self) -> Option<DataFrame<T>> {
        if self.mode != DataMode::Replay {
            return None;
        }
        self.emit()
    }
    fn emit(&mut self) -> Option<DataFrame<T>> {
        let records = self
            .frames
            .get(self.cursor % self.frames.len().max(1))?
            .clone();
        self.cursor = self.cursor.saturating_add(1);
        self.sequence = self.sequence.saturating_add(1);
        self.clock_ms = self.clock_ms.saturating_add(FIXTURE_CLOCK_MS);
        let status = if self.mode == DataMode::Replay {
            DataStatus::replay(self.source.clone(), self.clock_ms, self.sequence)
        } else {
            DataStatus::fixture(self.source.clone())
        };
        let frame = DataFrame {
            sequence: self.sequence,
            clock_ms: self.clock_ms,
            records,
            status,
        };
        for subscriber in &mut self.subscribers {
            subscriber(&frame);
        }
        Some(frame)
    }
}

/// A status-aware publication for live adapters; callers must supply a truthful status.
pub fn live_frame<T>(
    sequence: u64,
    clock_ms: i64,
    records: T,
    mut status: DataStatus,
) -> DataFrame<T> {
    if status.mode == DataMode::Fixture || status.mode == DataMode::Replay {
        status
            .provenance
            .get_or_insert_with(|| Provenance::fixture(status.source.clone()));
    }
    DataFrame {
        sequence,
        clock_ms,
        records,
        status,
    }
}
