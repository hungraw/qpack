// Prints the relay's secrets as .dev.vars lines (key and ML-DSA seed), checking the seed gives the SDK's key.
import { readFileSync } from 'node:fs';
import { shake256 } from '@noble/hashes/sha3';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { bytesToHex } from 'viem';
import { deriveUnifiedAccount } from '@qorechain/sdk';

const mnemonic = readFileSync(new URL('../../../qpack-relay.env', import.meta.url), 'utf8').match(/MNEMONIC="(.+)"/)[1];
const a = await deriveUnifiedAccount(mnemonic);
const seed = shake256(new TextEncoder().encode(`qorechain:pqc:v1|${a.cosmos}|${mnemonic}`), { dkLen: 32 });
if (bytesToHex(ml_dsa87.keygen(seed).publicKey) !== bytesToHex(a.pqc.publicKey)) throw new Error('seed does not give the SDK key');
console.log(`RELAY_PRIVATE_KEY=${a.privateKey}\nRELAY_PQC_SEED=${bytesToHex(seed)}`);
