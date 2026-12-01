// Wrapper for signer.wasm (built from ../signer). Byte arrays in, byte arrays out.
import { bytesToHex, hexToBytes, keccak256, serializeTransaction } from 'viem';
const OUT = 8192;

export function loadSigner(module) {
  const w = new WebAssembly.Instance(module, {}).exports;
  const io = () => new Uint8Array(w.memory.buffer, w.buffer(), 16384);

  return {
    /** ML-DSA-87, hedged with fresh randomness, empty context: what QoreChain checks for hybrid txs. */
    mldsaSign(seed, message) {
      const m = io();
      m.set(seed, 0);
      m.set(crypto.getRandomValues(new Uint8Array(32)), 32);
      m.set(message, 64);
      const n = w.mldsa_sign(message.length);
      if (!n) throw new Error('ML-DSA signing failed');
      return io().slice(OUT, OUT + n);
    },
    /** The ML-DSA-87 public key for a seed. */
    mldsaPublic(seed) {
      io().set(seed, 0);
      return io().slice(OUT, OUT + w.mldsa_public());
    },
    /** r | s | recovery id over a 32-byte digest. */
    ecdsaSign(key, digest) {
      const m = io();
      m.set(key, 0);
      m.set(digest, 32);
      if (!w.ecdsa_sign()) throw new Error('bad secp256k1 key');
      return io().slice(OUT, OUT + 65);
    },
    publicKey(key) {
      io().set(key, 0);
      if (!w.public_key()) throw new Error('bad secp256k1 key');
      return io().slice(OUT, OUT + 33);
    },
    keccakTimes(value, times) {
      io().set(value, 0);
      w.keccak_times(times);
      return io().slice(OUT, OUT + 32);
    },
  };
}

/** A signed raw EVM transaction. */
export function signTransaction(signer, key, tx) {
  const sig = signer.ecdsaSign(key, hexToBytes(keccak256(serializeTransaction(tx))));
  return serializeTransaction(tx, { r: bytesToHex(sig.slice(0, 32)), s: bytesToHex(sig.slice(32, 64)), v: 27n + BigInt(sig[64]) });
}
