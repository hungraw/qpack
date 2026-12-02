# Qpack

Red packets with random shares on QoreChain. Live on testnet at [qpack.pages.dev](https://qpack.pages.dev).

Drop some QOR in a packet, and anyone who finds it can grab a share of what is left. Each share is drawn at random by Qtum'd (verifiable randomness on QoreChain), so even the sender cannot tell how big it will be.

Built for the Quantum Pass category of [Build Before Q-Day](https://build.qorechain.io).

[![Qpack](docs/media/cover.png)](docs/media/qpack.mp4)

[Watch the 64-second video](docs/media/qpack.mp4): a real grab and a real drop on testnet, then how a packet is sealed.

## How it plays

- **Grab.** Tap a packet on the tree. Each grab takes 5 to 30% of what is left, drawn by [Qtum'd](https://github.com/hungraw/qtum) and paid about 8 seconds later. Early grabbers tend to get more. Grabbing costs nothing: the relay pays the fees.
- **Drop a packet.** Put in some QOR, pick how long it stays open (15 minutes, 1 hour or 6 hours), add a note and optionally a lock. Sealing takes about a minute; the packet hangs dim until it is open.
- **Locks.** A riddle, a sum or an emoji rebus, from a ready list or your own. Answers ignore capitals and spaces. Locks are a fun guard, not security.
- **Sponsored packets.** Every grab has a 1 in 10 chance of a voucher worth up to 10% of the common pot, which tops up your next packet. It hangs with a soft gold aura.
- **Leaderboard.** Biggest single grab, most QOR given out, most grabs.
- **Wallet.** No sign-in: **Create wallet** makes one in the browser from 24 words, which you can export. **Connect QoreX** to top it up from QoreX, and withdraw goes back to the same QoreX.
- One grab per wallet per packet. A bot keeps eight packets of 0.5 to 1 QOR open, so there is always something to grab.

## What makes it QoreChain

A packet is not a deposit in a contract. Each packet is its own wallet, and the money stays there until someone grabs it.

- The packet wallet delegates to a small contract with **EIP-7702**, which QoreChain only accepts with the wallet's **post-quantum (ML-DSA-87) consent**.
- It then opens its own **EVM authorisation window**, a post-quantum signed limit on how much may leave, how many times, and until which block. Value can only leave a delegated wallet while its window is open.
- Then the browser **drops the key**, so the window stays open until the deadline and the sender cannot close it early.
- At the deadline anything left is swept to the common pot, which pays for sponsored packets. Nothing is lost and nothing returns to the sender.

## Quantum Pass checklist

| Requirement | Where |
| --- | --- |
| Started from `create-qorechain-dapp` (fullstack-web) | first commit |
| Connects QoreX | Connect QoreX, then Top up and Withdraw in the wallet (`window.qorex.native.signAndBroadcast`) |
| Hybrid-signed transaction | every send from the browser wallet and every packet's own setup is signed with secp256k1 and ML-DSA-87; QoreX top-ups are hybrid-signed by QoreX |
| Deployed on testnet | Pot `0x13f6aa83e2d869f7c59fb3e35c167d2d8c26a3a6`, Packet code `0x7348F1C0B9ffcd4DF31AbdbfD10306dEB41C3Cf3`, relay `0x530A025664B1C04985866e86a3efccC27ae3E200` |

## Tests

`cd contracts && forge test`: 13 tests on the Pot and Packet contracts, including a fuzz test on the 5 to 30% share and an invariant run (128,000 random grabs, draws and sponsorships) checking that vouchers always add up to what the pot has promised and that the pot always holds it. Each test was checked by breaking the line it covers and seeing it fail.

## Tested on testnet

All with real transactions through the live site and relay:

- Deposit, withdraw, and a drop sealed in about a minute.
- Open grabs paid about 8 seconds after the click; a locked grab refused with the wrong answer and paid with the right one.
- One grab per wallet per packet, and no grab after the deadline.
- Leftovers swept to the pot after the deadline, and a voucher won and spent on the holder's next packet.

## AI usage and audit

- How the project was built with Claude Code: [AI_USAGE.md](AI_USAGE.md).
- QCAI audit: 65/100, every finding answered in [docs/audit](docs/audit/README.md).

## Credits

- Scaffolded with [create-qorechain-dapp](https://www.npmjs.com/package/create-qorechain-dapp) (fullstack-web template) and built on [`@qorechain/sdk`](https://github.com/qorechain/qorechain-sdk).
- Randomness from [Qtum'd](https://github.com/hungraw/qtum), used as an outside service.
- Video voice by ElevenLabs; music and sound made in code.

## Licence

MIT
