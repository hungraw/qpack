//! The bot's signing and hashing, built to WebAssembly because the same work in JavaScript
//! takes longer than the 10 ms of CPU a free Cloudflare Worker gets.
//! Inputs and outputs go through one shared buffer: JS writes at IN, reads results at OUT.

use fips204::ml_dsa_87;
use fips204::traits::{KeyGen, SerDes, Signer};
use k256::ecdsa::SigningKey;
use sha3::{Digest, Keccak256};

const OUT: usize = 8192;
static mut BUF: [u8; 16384] = [0; 16384];

fn buf() -> &'static mut [u8; 16384] {
    unsafe { &mut *core::ptr::addr_of_mut!(BUF) }
}

fn take32(at: usize) -> [u8; 32] {
    buf()[at..at + 32].try_into().unwrap()
}

#[no_mangle]
pub extern "C" fn buffer() -> *mut u8 {
    buf().as_mut_ptr()
}

/// In: ML-DSA-87 seed (32) | randomness (32) | message (len). Out: the 4,627-byte signature. Returns its length, 0 on failure.
#[no_mangle]
pub extern "C" fn mldsa_sign(len: usize) -> usize {
    if 64 + len > OUT {
        return 0;
    }
    let (_pk, sk) = ml_dsa_87::KG::keygen_from_seed(&take32(0));
    let msg = buf()[64..64 + len].to_vec();
    match sk.try_sign_with_seed(&take32(32), &msg, &[]) {
        Ok(sig) => {
            buf()[OUT..OUT + sig.len()].copy_from_slice(&sig);
            sig.len()
        }
        Err(_) => 0,
    }
}

/// In: ML-DSA-87 seed (32). Out: the 2,592-byte public key. Returns its length.
#[no_mangle]
pub extern "C" fn mldsa_public() -> usize {
    let (pk, _sk) = ml_dsa_87::KG::keygen_from_seed(&take32(0));
    let bytes = pk.into_bytes();
    buf()[OUT..OUT + bytes.len()].copy_from_slice(&bytes);
    bytes.len()
}

/// In: secp256k1 key (32) | digest (32). Out: r (32) | s (32) | recovery id (1), with low s. Returns 1, or 0 on a bad key.
#[no_mangle]
pub extern "C" fn ecdsa_sign() -> u32 {
    let Ok(key) = SigningKey::from_slice(&take32(0)) else { return 0 };
    let Ok((sig, recid)) = key.sign_prehash_recoverable(&take32(32)) else { return 0 };
    buf()[OUT..OUT + 64].copy_from_slice(&sig.to_bytes());
    buf()[OUT + 64] = recid.to_byte();
    1
}

/// In: secp256k1 key (32). Out: the 33-byte compressed public key. Returns 1, or 0 on a bad key.
#[no_mangle]
pub extern "C" fn public_key() -> u32 {
    let Ok(key) = SigningKey::from_slice(&take32(0)) else { return 0 };
    let point = key.verifying_key().to_encoded_point(true);
    buf()[OUT..OUT + 33].copy_from_slice(point.as_bytes());
    1
}

/// In: a 32-byte value. Out: keccak256 applied `times` times. Walks a provider list from a checkpoint.
#[no_mangle]
pub extern "C" fn keccak_times(times: u32) {
    let mut v = take32(0);
    for _ in 0..times {
        v = Keccak256::digest(v).into();
    }
    buf()[OUT..OUT + 32].copy_from_slice(&v);
}
