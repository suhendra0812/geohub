//! # geohub-policy
//!
//! The pure (I/O free) authorization model of GeoHub. Everything that decides
//! *who may see or change what* lives here so it can be unit tested exhaustively
//! and reused by every transport (REST, vector tiles, sync, exports).
//!
//! Layers, from coarse to fine:
//!
//! 1. [`Role`] → a default set of [`Privilege`]s, adjustable per user
//!    (grant / revoke overrides).
//! 2. Asset-level [`Permission`] (`view` < `edit` < `manage`) derived from
//!    ownership, the asset's [`Visibility`] and explicit [`Share`]s to users or
//!    teams (with optional expiry).
//! 3. Row- and field-level [`PolicyRule`]s on dataset assets, compiled to
//!    parameterised SQL by [`Filter::to_sql`]. Deny-by-default once an asset has
//!    any rule; owners/managers bypass.

mod access;
mod filter;
mod role;
mod rule;

pub use access::*;
pub use filter::*;
pub use role::*;
pub use rule::*;
