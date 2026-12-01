// Hybrid Cosmos txs (secp256k1 plus ML-DSA-87) signed in WebAssembly, since ML-DSA in plain JavaScript
// takes longer than a free Worker's 10 ms of CPU. signer.wasm and signer.js come from hungraw/qtum (worker/signer).
import { hexToBytes, keccak256 } from 'viem';
import { AlgorithmDilithium5, buildHybridSignatureExtension, encodeHybridExtension, hybridSignBytes, qorechainRegistry } from '@qorechain/sdk';
import { AuthInfo, SignDoc, TxBody, TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx';
import { SignMode } from 'cosmjs-types/cosmos/tx/signing/v1beta1/signing';
import { PubKey } from 'cosmjs-types/cosmos/crypto/secp256k1/keys';

const CHAIN_ID = 'qorechain-diana';

/** who = { cosmos, key (hex secp256k1), seed (hex ML-DSA seed) }. Returns the tx hash, or throws with the chain's log.
 * classical leaves out the ML-DSA layer: only for registering the account's ML-DSA key. */
export async function sendHybrid(env, signer, who, messages, gas = 600_000, classical = false) {
  const { account } = await (await fetch(`${env.REST_URL}/cosmos/auth/v1beta1/accounts/${who.cosmos}`)).json();
  const key = hexToBytes(who.key);
  const anys = messages.map((m) => qorechainRegistry().encodeAsAny(m));
  const publicKey = { typeUrl: '/cosmos.evm.crypto.v1.ethsecp256k1.PubKey', value: PubKey.encode({ key: signer.publicKey(key) }).finish() };
  const authInfoBytes = AuthInfo.encode(
    AuthInfo.fromPartial({
      signerInfos: [{ publicKey, modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } }, sequence: BigInt(account.sequence) }],
      fee: { amount: [{ denom: 'uqor', amount: String(Math.ceil(gas * 0.13)) }], gasLimit: BigInt(gas) },
    }),
  ).finish();
  const unsigned = TxBody.encode(TxBody.fromPartial({ messages: anys })).finish();
  const extension = classical ? null : encodeHybridExtension(buildHybridSignatureExtension({ algorithmId: AlgorithmDilithium5, signature: signer.mldsaSign(hexToBytes(who.seed), hybridSignBytes('v2', CHAIN_ID, unsigned, authInfoBytes)) }));
  const bodyBytes = classical ? unsigned : TxBody.encode(TxBody.fromPartial({ messages: anys, extensionOptions: [extension] })).finish();
  const signDoc = SignDoc.encode(SignDoc.fromPartial({ bodyBytes, authInfoBytes, chainId: CHAIN_ID, accountNumber: BigInt(account.account_number) })).finish();
  const signature = signer.ecdsaSign(key, keccak256(signDoc, 'bytes')).slice(0, 64);
  const tx = TxRaw.encode(TxRaw.fromPartial({ bodyBytes, authInfoBytes, signatures: [signature] })).finish();
  const res = await fetch(`${env.REST_URL}/cosmos/tx/v1beta1/txs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tx_bytes: btoa(String.fromCharCode(...tx)), mode: 'BROADCAST_MODE_SYNC' }),
  });
  const { tx_response: r } = await res.json();
  if (!r || r.code !== 0) throw new Error(`refused: ${r?.code} ${r?.raw_log}`);
  return r.txhash;
}

export async function windowStatus(env, cosmos) {
  return (await fetch(`${env.REST_URL}/qorechain/pqc/v1/evm_window/${cosmos}`)).json();
}
