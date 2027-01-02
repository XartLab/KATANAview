// SPDX-License-Identifier: GPL-3.0-only
//! The clocks the engine reads (run timeouts, profiling, `timenow`). On a native target they are
//! `std`'s. On `wasm32-unknown-unknown` `std` has none and panics when asked, so the host supplies
//! them: `katana.now_ms` is a monotonic clock and `katana.epoch_ms` the wall clock, both in
//! milliseconds (`loadPine` in `src/index.ts` gives them).

#[cfg(not(all(target_arch = "wasm32", target_os = "unknown")))]
pub use std::time::{Instant, SystemTime, UNIX_EPOCH};

#[cfg(all(target_arch = "wasm32", target_os = "unknown"))]
pub use host::{Instant, SystemTime, UNIX_EPOCH};

#[cfg(all(target_arch = "wasm32", target_os = "unknown"))]
mod host {
    use std::ops::{Add, AddAssign, Sub};
    use std::time::Duration;

    #[link(wasm_import_module = "katana")]
    unsafe extern "C" {
        fn now_ms() -> f64;
        fn epoch_ms() -> f64;
    }

    fn seconds(millis: f64) -> Duration {
        Duration::from_secs_f64(millis.max(0.0) / 1000.0)
    }

    #[derive(Clone, Copy, Debug, PartialEq, PartialOrd)]
    pub struct Instant(f64);

    impl Instant {
        pub fn now() -> Self {
            // SAFETY: the host provides the import (`loadPine`), takes no arguments and returns a number.
            Self(unsafe { now_ms() })
        }

        pub fn elapsed(&self) -> Duration {
            Self::now().duration_since(*self)
        }

        pub fn duration_since(&self, earlier: Self) -> Duration {
            seconds(self.0 - earlier.0)
        }

        pub fn saturating_duration_since(&self, earlier: Self) -> Duration {
            self.duration_since(earlier)
        }

        pub fn checked_duration_since(&self, earlier: Self) -> Option<Duration> {
            (self.0 >= earlier.0).then(|| self.duration_since(earlier))
        }

        pub fn checked_add(&self, duration: Duration) -> Option<Self> {
            Some(Self(self.0 + duration.as_secs_f64() * 1000.0))
        }
    }

    impl Add<Duration> for Instant {
        type Output = Instant;
        fn add(self, duration: Duration) -> Instant {
            Instant(self.0 + duration.as_secs_f64() * 1000.0)
        }
    }

    impl AddAssign<Duration> for Instant {
        fn add_assign(&mut self, duration: Duration) {
            self.0 += duration.as_secs_f64() * 1000.0;
        }
    }

    impl Sub for Instant {
        type Output = Duration;
        fn sub(self, earlier: Instant) -> Duration {
            self.duration_since(earlier)
        }
    }

    #[derive(Clone, Copy, Debug, PartialEq, PartialOrd)]
    pub struct SystemTime(f64);

    pub const UNIX_EPOCH: SystemTime = SystemTime(0.0);

    #[derive(Debug)]
    pub struct SystemTimeError;

    impl SystemTime {
        pub fn now() -> Self {
            // SAFETY: as for `now_ms`.
            Self(unsafe { epoch_ms() })
        }

        pub fn duration_since(&self, earlier: Self) -> Result<Duration, SystemTimeError> {
            if self.0 >= earlier.0 {
                Ok(seconds(self.0 - earlier.0))
            } else {
                Err(SystemTimeError)
            }
        }
    }
}
