<div align="center">

<img src="docs/media/cover.png" alt="Qpack: red packets with random shares" width="720">

**Red packets with random shares on QoreChain. Nobody, not even the sender, can take the money back.**

[![Built on QoreChain](https://build.qorechain.io/badge/qpack.svg)](https://build.qorechain.io/p/qpack)
[![CI](https://github.com/hungraw/qpack/actions/workflows/ci.yml/badge.svg)](https://github.com/hungraw/qpack/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
[![Testnet: chain 9800](https://img.shields.io/badge/testnet-chain%209800-orange.svg)](#addresses)

[**Try it**](https://qpack.pages.dev) · [**Watch the video**](docs/media/qpack.mp4) (62 s) · [**How a packet is sealed**](#how-a-packet-is-sealed) · [**AI usage**](AI_USAGE.md)

</div>

| The tree | Grab a packet |
|---|---|
| ![Packets hanging on a peach blossom tree](docs/media/site-home.jpg) | ![A packet's card with Grab a share](docs/media/site-grab.jpg) |
| **Your share, drawn by Qtum'd** | **Drop your own** |
| ![0.185 QOR, 24.9% of what was left](docs/media/site-paid.jpg) | ![Drop a packet form with a riddle lock](docs/media/site-drop.jpg) |

Built for the Quantum Pass category of [Build Before Q-Day](https://build.qorechain.io).

## How it plays

- **Grab.** Tap a packet on the tree. Each grab takes 5 to 30% of what is left, drawn by [Qtum'd](https://github.com/hungraw/qtum) and paid about 8 seconds later. Early grabbers tend to get more.
- **Free to grab.** No sign-in and no gas: the relay pays the fees.
- **Drop a packet.** Put in some QOR, pick how long it stays open (15 minutes, 1 hour or 6 hours), add a note and optionally a lock. Sealing takes about a minute; the packet hangs dim until it is open.
- **Locks.** A riddle, a sum or an emoji rebus, from a ready list or your own. Answers ignore capitals and spaces. Locks are a fun guard, not security.
- **Sponsored packets.** Every grab has a 1 in 10 chance of a voucher worth up to 10% of the common pot, which tops up your next packet. It hangs with a soft gold aura.
- **Leaderboard.** Biggest single grab, most QOR given out, most grabs.
- **Wallet.** **Create wallet** makes one in the browser from 24 words, which you can export. **Connect QoreX** to top it up, and withdraw goes back to the same QoreX.
- One grab per wallet per packet. A bot keeps eight packets of 0.5 to 1 QOR open, so there is always something to grab.

## How a packet is sealed

A packet is not a deposit in a contract. Each packet is its own wallet, and the money stays there until someone grabs it.

1. **Its own wallet.** The browser makes a fresh wallet for the packet and registers its post-quantum (ML-DSA-87) key.
2. **Delegated with consent.** The wallet delegates to a small contract with **EIP-7702**, which QoreChain only accepts with the wallet's post-quantum consent.
3. **An EVM window for exactly the gift.** It opens its own **EVM authorisation window**, a post-quantum signed limit on how much may leave, how many times, and until which block. Value can only leave a delegated wallet while its window is open.
4. **The key is thrown away.** The browser then drops the key, so the window stays open until the deadline and the sender cannot close it early or take the money back.
5. **Leftovers go to the pot.** At the deadline anything left is swept to the common pot, which pays for sponsored packets. Nothing is lost and nothing returns to the sender.

Grabs go through a pot contract: each grab asks Qtum'd for a number, and the callback pays the share from the packet wallet. A locked packet turns its answer into a key that signs the grabber's own address, so a correct answer copied from the mempool pays nobody else.

## Tested on testnet

| Check | Result | How |
|---|---|---|
| Fund a packet, seal it, grab twice, sweep after the deadline | All passed, with real transactions through the live relay | `contracts/script/e2e.mjs` |
| Drop from the site | Sealed in about a minute | Live site |
| Open grab | Paid about 8 s after the click | Live site |
| Locked grab | Wrong answer refused, right answer paid | Live site |
| One grab per wallet per packet, no grab after the deadline | Both refused | Live site |
| Voucher | Won on a grab and spent on the holder's next packet | Live site |
| Foundry tests | 13 pass, including a fuzz test on the 5 to 30% share and an invariant run of 128,000 random calls | `forge test` |

Each Foundry test was checked by breaking the line it covers and seeing it fail. The invariant run checks that vouchers always add up to what the pot has promised, and that the pot always holds it.

To rerun the live test, put a funded testnet account in `test-account.env` (`MNEMONIC="..."`) in the folder above the repo, then:

```bash
cd contracts && npm install && forge build && node script/e2e.mjs
```

## Quantum Pass checklist

| Requirement | Where |
|---|---|
| Started from `create-qorechain-dapp` (fullstack-web) | First commit |
| Connects QoreX | Connect QoreX, then Top up and Withdraw in the wallet (`window.qorex.native.signAndBroadcast`) |
| Hybrid-signed transaction | Every send from the browser wallet and every packet's own setup is signed with secp256k1 and ML-DSA-87; QoreX top-ups are hybrid-signed by QoreX |
| Deployed on testnet | [Addresses](#addresses) |
| QCAI audit | 65/100, every finding answered: [docs/audit](docs/audit/README.md) |
| Foundry tests | [contracts/test](contracts/test), run by CI on every push |
| MIT licence | [LICENSE](LICENSE) |
| Featured image, video | [cover.png](docs/media/cover.png), [qpack.mp4](docs/media/qpack.mp4) |
| AI usage | [AI_USAGE.md](AI_USAGE.md) |

## Addresses

QoreChain testnet, chain 9800.

| | Address |
|---|---|
| Pot | `0x13f6aa83e2d869f7c59fb3e35c167d2d8c26a3a6` |
| Packet code (EIP-7702 target) | `0x7348F1C0B9ffcd4DF31AbdbfD10306dEB41C3Cf3` |
| Relay | `0x530A025664B1C04985866e86a3efccC27ae3E200` |
| Qtum'd, the randomness service | `0xb6EAFf4a525E711Cb90bf9DD57c389390a748386` |

Deploy record: [contracts/deployments/testnet.json](contracts/deployments/testnet.json).

## Run it locally

```bash
npm install && npm run dev
```

The site talks to the live testnet contracts and relay, so nothing else is needed to try it. For the contracts: `cd contracts && forge test`. The relay is a Cloudflare Worker in `relay/`; `node relay/script/secrets.mjs` prints its secrets from an env file kept outside the repo.

## Layout

- `src/`: the site (Vite and three.js, no framework): tree, wallet, drop and grab flows
- `contracts/`: the Pot contract, Foundry tests and testnet scripts
- `relay/`: Cloudflare Worker that pays fees, seals the bot's packets and sweeps on a timer
- `docs/`: QCAI audit and media

## Credits

- Scaffolded with [create-qorechain-dapp](https://www.npmjs.com/package/create-qorechain-dapp) (fullstack-web template) and built on [`@qorechain/sdk`](https://github.com/qorechain/qorechain-sdk)
- Randomness from [Qtum'd](https://github.com/hungraw/qtum), used as an outside service
- three.js, viem, noble, Foundry, Cloudflare Workers and Pages
- Site sound effects made with [ElevenLabs](https://elevenlabs.io)
- Video: [Remotion](https://remotion.dev), voice by ElevenLabs; music and the other sounds made in code

## Licence

MIT
