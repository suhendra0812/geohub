//! Outbound network guard shared by the OGC proxy and data sources.
//!
//! A host is resolved once and **every** resolved address must be allowed:
//! public addresses always; private/loopback addresses only when the host
//! name or the address matches an admin rule
//! (`GEOHUB_DATASOURCE_PRIVATE_HOSTS`). Link-local (cloud metadata),
//! unspecified, multicast and broadcast addresses are never allowed.
//! Callers connect to the returned addresses, not the name, where the driver
//! allows it.

use std::net::{IpAddr, SocketAddr};

use crate::config::Config;
use crate::error::AppError;

#[derive(Debug, Clone, PartialEq)]
pub enum HostRule {
    /// `db` matches exactly; `.corp.example` matches the name and its subdomains.
    Name(String),
    Cidr(IpAddr, u8),
}

#[derive(Debug, Clone, Default)]
pub struct NetPolicy {
    pub private: Vec<HostRule>,
    /// Development: every private and loopback address is reachable, so a service on this machine or
    /// the office network can be tried without listing it. Blocked addresses stay blocked.
    pub open_private: bool,
    /// Production: plain `http` only to a private address that the allowlist opened.
    pub https_only: bool,
}

#[derive(Debug)]
pub enum NetError {
    Invalid,
    NotAllowed(&'static str),
    Resolve,
}

impl From<NetError> for AppError {
    fn from(e: NetError) -> Self {
        match e {
            NetError::Invalid => AppError::bad("invalid host"),
            NetError::NotAllowed(m) => AppError::Forbidden(m),
            NetError::Resolve => AppError::BadGateway("could not resolve host".into()),
        }
    }
}

impl NetPolicy {
    /// The policy of this deployment: the allowlist plus the mode (`APP_ENV`).
    pub fn from_config(cfg: &Config) -> Result<Self, String> {
        let mut p = Self::parse(&cfg.datasource_private_hosts)?;
        p.open_private = !cfg.production;
        p.https_only = cfg.production;
        Ok(p)
    }

    /// Refuses plain `http` to a public address in production. Private addresses reach this point
    /// only when the allowlist opened them, so they may stay on http (inside the network).
    pub fn check_scheme(&self, scheme: &str, addrs: &[SocketAddr]) -> Result<(), NetError> {
        if self.https_only && scheme == "http" && addrs.iter().any(|a| is_public_ip(a.ip())) {
            return Err(NetError::NotAllowed("plain http is not allowed in production; use https"));
        }
        Ok(())
    }

    pub fn parse(s: &str) -> Result<Self, String> {
        let mut private = Vec::new();
        for item in s.split(',').map(str::trim).filter(|i| !i.is_empty()) {
            let item = item.to_ascii_lowercase();
            if let Some((ip, bits)) = item.split_once('/') {
                let ip: IpAddr = ip.parse().map_err(|_| format!("invalid CIDR {item:?}"))?;
                let bits: u8 = bits.parse().map_err(|_| format!("invalid CIDR {item:?}"))?;
                if bits > if ip.is_ipv4() { 32 } else { 128 } {
                    return Err(format!("invalid CIDR {item:?}"));
                }
                private.push(HostRule::Cidr(ip, bits));
            } else if let Ok(ip) = item.parse::<IpAddr>() {
                private.push(HostRule::Cidr(ip, if ip.is_ipv4() { 32 } else { 128 }));
            } else if item
                .trim_start_matches('.')
                .split('.')
                .all(|l| !l.is_empty() && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
            {
                private.push(HostRule::Name(item));
            } else {
                return Err(format!("invalid host rule {item:?}"));
            }
        }
        Ok(Self { private, ..Self::default() })
    }

    fn allows_private(&self, host: &str, ip: IpAddr) -> bool {
        self.open_private
            || self.private.iter().any(|r| match r {
                HostRule::Name(n) => match n.strip_prefix('.') {
                    Some(suffix) => host == suffix || host.ends_with(n.as_str()),
                    None => host == n,
                },
                HostRule::Cidr(net, bits) => in_cidr(ip, *net, *bits),
            })
    }

    /// True when `host` itself is on the private allowlist (a name rule, or an
    /// IP literal inside a CIDR rule). Used where a setting is only acceptable
    /// for allowlisted private hosts (e.g. a database without TLS).
    pub fn is_listed_private(&self, host: &str) -> bool {
        let h = host.trim().trim_matches(['[', ']']).to_ascii_lowercase();
        match h.parse::<IpAddr>() {
            Ok(ip) => !is_public_ip(ip) && self.allows_private(&h, ip),
            Err(_) => {
                (self.open_private && looks_local(&h))
                    || self.private.iter().any(|r| match r {
                        HostRule::Name(n) => match n.strip_prefix('.') {
                            Some(suffix) => h == suffix || h.ends_with(n.as_str()),
                            None => h == *n,
                        },
                        HostRule::Cidr(..) => false,
                    })
            }
        }
    }
}

/// A name that can only be local: one label (`db`, `localhost`) or a local suffix. Development lets TLS be
/// turned off for these without listing them; a dotted public name such as `example.org` never counts.
fn looks_local(h: &str) -> bool {
    !h.contains('.') || [".local", ".localhost", ".internal", ".lan"].iter().any(|s| h.ends_with(s))
}

fn in_cidr(ip: IpAddr, net: IpAddr, bits: u8) -> bool {
    match (ip, net) {
        (IpAddr::V4(a), IpAddr::V4(n)) => {
            let mask = if bits == 0 { 0 } else { u32::MAX << (32 - bits as u32) };
            u32::from(a) & mask == u32::from(n) & mask
        }
        (IpAddr::V6(a), IpAddr::V6(n)) => {
            let mask = if bits == 0 { 0 } else { u128::MAX << (128 - bits as u32) };
            u128::from(a) & mask == u128::from(n) & mask
        }
        _ => false,
    }
}

pub fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            !(v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.is_unspecified()
                || v4.is_multicast()
                || o[0] == 0
                || (o[0] == 100 && (o[1] & 0xC0) == 64) // CGNAT
                || (o[0] == 198 && (o[1] == 18 || o[1] == 19)) // benchmarking
                || o[0] >= 240)
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_public_ip(IpAddr::V4(v4));
            }
            let s = v6.segments();
            !(v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() || (s[0] & 0xfe00) == 0xfc00 || (s[0] & 0xffc0) == 0xfe80)
        }
    }
}

/// Addresses no rule can open: link-local (cloud metadata), unspecified,
/// multicast, broadcast and the AWS IPv6 metadata address.
pub(crate) fn always_blocked(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_link_local() || v4.is_unspecified() || v4.is_multicast() || v4.is_broadcast() || v4.octets()[0] == 0,
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return always_blocked(IpAddr::V4(v4));
            }
            v6.is_unspecified()
                || v6.is_multicast()
                || (v6.segments()[0] & 0xffc0) == 0xfe80
                || v6 == "fd00:ec2::254".parse::<std::net::Ipv6Addr>().unwrap()
        }
    }
}

fn check(policy: &NetPolicy, host: &str, addrs: &[SocketAddr]) -> Result<(), NetError> {
    if addrs.is_empty() {
        return Err(NetError::Resolve);
    }
    for a in addrs {
        let ip = a.ip();
        if always_blocked(ip) {
            return Err(NetError::NotAllowed("host resolves to a blocked address"));
        }
        if !is_public_ip(ip) && !policy.allows_private(host, ip) {
            return Err(NetError::NotAllowed("host resolves to a private address that is not allowed"));
        }
    }
    Ok(())
}

fn normalise(host: &str) -> Result<String, NetError> {
    let h = host.trim().trim_matches(['[', ']']).to_ascii_lowercase();
    if h.is_empty() || h.contains(['/', '@', ' ']) {
        return Err(NetError::Invalid);
    }
    Ok(h)
}

/// Same as [`resolve_checked`] with an injectable resolver (tests).
#[cfg(test)]
pub fn resolve_checked_with(
    policy: &NetPolicy,
    host: &str,
    port: u16,
    resolver: impl Fn(&str, u16) -> std::io::Result<Vec<SocketAddr>>,
) -> Result<Vec<SocketAddr>, NetError> {
    let h = normalise(host)?;
    let addrs = match h.parse::<IpAddr>() {
        Ok(ip) => vec![SocketAddr::new(ip, port)],
        Err(_) => resolver(&h, port).map_err(|_| NetError::Resolve)?,
    };
    check(policy, &h, &addrs)?;
    Ok(addrs)
}

/// Resolves `host` and returns its addresses when every one is allowed.
pub async fn resolve_checked(policy: &NetPolicy, host: &str, port: u16) -> Result<Vec<SocketAddr>, NetError> {
    let h = normalise(host)?;
    let addrs: Vec<SocketAddr> = match h.parse::<IpAddr>() {
        Ok(ip) => vec![SocketAddr::new(ip, port)],
        Err(_) => tokio::net::lookup_host((h.as_str(), port)).await.map_err(|_| NetError::Resolve)?.collect(),
    };
    check(policy, &h, &addrs)?;
    Ok(addrs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::SocketAddr;

    fn fake(map: &'static [(&'static str, &'static str)]) -> impl Fn(&str, u16) -> std::io::Result<Vec<SocketAddr>> {
        move |host, port| {
            let v: Vec<SocketAddr> =
                map.iter().filter(|(h, _)| *h == host).map(|(_, ip)| SocketAddr::new(ip.parse().unwrap(), port)).collect();
            if v.is_empty() {
                Err(std::io::Error::other("nxdomain"))
            } else {
                Ok(v)
            }
        }
    }

    #[test]
    fn public_host_allowed() {
        let p = NetPolicy::parse("").unwrap();
        let r = resolve_checked_with(&p, "example.org", 443, fake(&[("example.org", "93.184.215.14")])).unwrap();
        assert_eq!(r[0].port(), 443);
    }

    #[test]
    fn private_ip_refused_without_rule() {
        let p = NetPolicy::parse("").unwrap();
        assert!(matches!(resolve_checked_with(&p, "db", 5432, fake(&[("db", "172.18.0.2")])), Err(NetError::NotAllowed(_))));
        assert!(matches!(resolve_checked_with(&p, "10.0.0.1", 5432, fake(&[])), Err(NetError::NotAllowed(_))));
    }

    #[test]
    fn private_ip_allowed_by_cidr() {
        let p = NetPolicy::parse("10.20.0.0/16").unwrap();
        assert!(resolve_checked_with(&p, "10.20.3.4", 1433, fake(&[])).is_ok());
        assert!(resolve_checked_with(&p, "10.21.0.1", 1433, fake(&[])).is_err());
        assert!(resolve_checked_with(&p, "sql.corp", 1433, fake(&[("sql.corp", "10.20.9.9")])).is_ok());
    }

    #[test]
    fn private_allowed_by_name() {
        let p = NetPolicy::parse("db, .corp.example").unwrap();
        assert!(resolve_checked_with(&p, "db", 5432, fake(&[("db", "172.18.0.2")])).is_ok());
        assert!(resolve_checked_with(&p, "gis.corp.example", 443, fake(&[("gis.corp.example", "192.168.1.10")])).is_ok());
        assert!(resolve_checked_with(&p, "dbx", 5432, fake(&[("dbx", "172.18.0.3")])).is_err());
        // every resolved address must pass
        assert!(resolve_checked_with(&p, "evil", 80, fake(&[("evil", "8.8.8.8"), ("evil", "10.0.0.1")])).is_err());
    }

    #[test]
    fn metadata_always_refused() {
        let p = NetPolicy::parse("169.254.0.0/16, meta, fd00:ec2::/64").unwrap();
        assert!(resolve_checked_with(&p, "169.254.169.254", 80, fake(&[])).is_err());
        assert!(resolve_checked_with(&p, "meta", 80, fake(&[("meta", "169.254.169.254")])).is_err());
        assert!(resolve_checked_with(&p, "fd00:ec2::254", 80, fake(&[])).is_err());
        assert!(resolve_checked_with(&p, "0.0.0.0", 80, fake(&[])).is_err());
    }

    #[test]
    fn development_opens_private_hosts_but_never_metadata() {
        let p = NetPolicy { open_private: true, ..Default::default() };
        assert!(resolve_checked_with(&p, "localhost", 80, fake(&[("localhost", "127.0.0.1")])).is_ok());
        assert!(resolve_checked_with(&p, "gis.office", 443, fake(&[("gis.office", "192.168.1.10")])).is_ok());
        assert!(resolve_checked_with(&p, "10.0.0.5", 5432, fake(&[])).is_ok());
        assert!(resolve_checked_with(&p, "169.254.169.254", 80, fake(&[])).is_err());
        assert!(resolve_checked_with(&p, "0.0.0.0", 80, fake(&[])).is_err());
        assert!(p.is_listed_private("db"), "development may turn TLS off for a local database");
        assert!(p.is_listed_private("gis.office.local"));
        assert!(!p.is_listed_private("example.org"), "a public name is never local");
    }

    #[test]
    fn production_keeps_private_closed_and_wants_https() {
        let p = NetPolicy { https_only: true, ..NetPolicy::parse("10.20.0.0/16").unwrap() };
        assert!(resolve_checked_with(&p, "localhost", 80, fake(&[("localhost", "127.0.0.1")])).is_err());
        let public: Vec<SocketAddr> = vec!["8.8.8.8:80".parse().unwrap()];
        let inside: Vec<SocketAddr> = vec!["10.20.3.4:80".parse().unwrap()];
        assert!(p.check_scheme("http", &public).is_err());
        assert!(p.check_scheme("https", &public).is_ok());
        assert!(p.check_scheme("http", &inside).is_ok(), "a listed private host may stay on http");
        assert!(NetPolicy::default().check_scheme("http", &public).is_ok(), "development allows http");
    }

    #[test]
    fn listed_private_hosts() {
        let p = NetPolicy::parse("db, .corp.example, 10.20.0.0/16").unwrap();
        assert!(p.is_listed_private("db"));
        assert!(p.is_listed_private("sql.corp.example"));
        assert!(p.is_listed_private("10.20.1.1"));
        assert!(!p.is_listed_private("example.org"));
        assert!(!p.is_listed_private("10.21.1.1"));
        assert!(!NetPolicy::parse("0.0.0.0/0").unwrap().is_listed_private("8.8.8.8"), "public IPs are never 'private'");
    }

    #[test]
    fn parse_rejects_garbage() {
        assert!(NetPolicy::parse("10.0.0.0/40").is_err());
        assert!(NetPolicy::parse("not a host!").is_err());
        assert!(NetPolicy::parse("10.0.0.0/8,,db").is_ok());
    }

    #[test]
    fn blocks_private_addresses() {
        for ip in [
            "127.0.0.1",
            "10.0.0.5",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "fd00::1",
            "fe80::1",
            "::ffff:10.0.0.1",
        ] {
            assert!(!is_public_ip(ip.parse().unwrap()), "{ip} should be blocked");
        }
        for ip in ["8.8.8.8", "2606:4700::1111"] {
            assert!(is_public_ip(ip.parse().unwrap()), "{ip} should be allowed");
        }
    }
}
