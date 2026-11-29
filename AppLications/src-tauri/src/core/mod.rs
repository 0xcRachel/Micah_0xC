//! Cross-cutting infrastructure: errors, HTTP, caching, endpoint resolution,
//! provider chain, and the depot mapping model.
//!
//! Nothing in here knows about Tauri. That keeps it unit-testable and stops the
//! "every command re-implements the same lookup" pattern from creeping back.

pub mod cache;
pub mod config;
pub mod error;
pub mod mapping;
pub mod net;
pub mod providers;

pub use error::AppResult;
