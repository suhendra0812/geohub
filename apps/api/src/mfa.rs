//! TOTP (RFC 6238, HMAC-SHA1, 6 digits, 30 s) and recovery codes.

use hmac::{Hmac, Mac};
use sha1::Sha1;
use subtle::ConstantTimeEq;

pub const STEP_SECS: u64 = 30;
const ALPHABET: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";

pub fn new_secret() -> [u8; 20] {
    let mut s = [0u8; 20];
    getrandom::fill(&mut s).expect("OS RNG unavailable");
    s
}

/// RFC 4648 base32 without padding, for authenticator apps.
pub fn base32(data: &[u8]) -> String {
    const A: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let (mut out, mut buf, mut bits) = (String::new(), 0u32, 0u32);
    for b in data {
        buf = (buf << 8) | *b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(A[((buf >> bits) & 31) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(A[((buf << (5 - bits)) & 31) as usize] as char);
    }
    out
}

pub fn step_at(unix_secs: i64) -> i64 {
    unix_secs.div_euclid(STEP_SECS as i64)
}

pub fn code_at(secret: &[u8], step: i64) -> u32 {
    let mut mac = Hmac::<Sha1>::new_from_slice(secret).expect("HMAC accepts any key length");
    mac.update(&(step as u64).to_be_bytes());
    let h = mac.finalize().into_bytes();
    let o = (h[19] & 0xf) as usize;
    let n = u32::from_be_bytes([h[o] & 0x7f, h[o + 1], h[o + 2], h[o + 3]]);
    n % 1_000_000
}

/// The step the code matches (one step either side of `now_step`), when it is
/// newer than `last_step`. Every candidate is compared, in constant time.
pub fn verify(secret: &[u8], code: &str, now_step: i64, last_step: Option<i64>) -> Option<i64> {
    let code: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    if code.len() != 6 || !code.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let mut hit = None;
    for step in now_step - 1..=now_step + 1 {
        let want = format!("{:06}", code_at(secret, step));
        if want.as_bytes().ct_eq(code.as_bytes()).into() && last_step.is_none_or(|l| step > l) {
            hit = Some(step);
        }
    }
    hit
}

pub fn otpauth_url(issuer: &str, account: &str, secret: &[u8]) -> String {
    let enc = |s: &str| url::form_urlencoded::byte_serialize(s.as_bytes()).collect::<String>().replace('+', "%20");
    format!(
        "otpauth://totp/{}:{}?secret={}&issuer={}&algorithm=SHA1&digits=6&period={STEP_SECS}",
        enc(issuer),
        enc(account),
        base32(secret),
        enc(issuer)
    )
}

/// `xxxxx-xxxxx`, 31 symbols without look-alikes, drawn without modulo bias.
pub fn new_recovery_code() -> String {
    let mut out = String::with_capacity(11);
    while out.len() < 11 {
        if out.len() == 5 {
            out.push('-');
            continue;
        }
        let mut b = [0u8; 1];
        getrandom::fill(&mut b).expect("OS RNG unavailable");
        if (b[0] as usize) < ALPHABET.len() * 8 {
            out.push(ALPHABET[b[0] as usize % ALPHABET.len()] as char);
        }
    }
    out
}

/// What is hashed and compared: lowercase, no dash or space.
pub fn normalize_recovery(code: &str) -> String {
    code.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_lowercase()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    // RFC 6238 appendix B, SHA-1, secret "12345678901234567890"; the RFC lists 8 digits.
    #[test]
    fn rfc6238_vectors() {
        let s = b"12345678901234567890";
        assert_eq!(code_at(s, step_at(59)), 287082);
        assert_eq!(code_at(s, step_at(1111111109)), 81804);
        assert_eq!(code_at(s, step_at(20000000000)), 353130);
    }

    #[test]
    fn verify_window_and_replay() {
        let s = b"12345678901234567890";
        let now = step_at(1111111109);
        let c = format!("{:06}", code_at(s, now));
        assert_eq!(verify(s, &c, now, None), Some(now));
        assert_eq!(verify(s, &c, now + 1, None), Some(now), "one step of clock drift");
        assert_eq!(verify(s, &c, now + 2, None), None);
        assert_eq!(verify(s, &c, now, Some(now)), None, "the same step cannot be used twice");
        assert_eq!(verify(s, " 081 804 ", now, None), Some(now), "spaces are ignored");
        assert_eq!(verify(s, "12345", now, None), None);
        assert_eq!(verify(s, "abcdef", now, None), None);
    }

    #[test]
    fn base32_and_uri() {
        assert_eq!(base32(b"12345678901234567890"), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        let u = otpauth_url("Geo Hub", "a@b.id", b"12345678901234567890");
        assert!(u.starts_with("otpauth://totp/Geo%20Hub:a%40b.id?secret=GEZDGNBVGY3TQOJQ"), "{u}");
    }

    #[test]
    fn recovery_codes() {
        let c = new_recovery_code();
        assert_eq!(c.len(), 11);
        assert_eq!(c.as_bytes()[5], b'-');
        assert_eq!(normalize_recovery(&c.to_uppercase()), normalize_recovery(&c));
        assert_ne!(c, new_recovery_code());
    }
}
