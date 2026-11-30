# Qpack

Red packets with random shares on QoreChain.

Drop some QOR in a packet, and anyone who finds it can grab a share of what is left. Each share is drawn at random by Qtum'd (verifiable randomness on QoreChain), so even the sender cannot tell how big it will be.

Built for the Quantum Pass category of [Build Before Q-Day](https://build.qorechain.io). Work in progress.

## How it plays

- **Drop a packet.** Fund it from QoreX, pick how long it stays open (10 minutes, 1 hour or 6 hours), and optionally lock it.
- **Grab.** Each grab takes 5 to 30% of what is left, drawn by [Qtum'd](https://github.com/hungraw/qtum) about 8 seconds later. Early grabbers tend to get more.
- **Locks.** Password, riddle, maths, emoji rebus or hidden word. Locks are a fun guard, not security.
- **Sponsored packets.** Every grab has a 1 in 10 chance of a sponsored next packet, worth a random amount up to 10% of the common pot.
- **Leaderboard.** Biggest single grab, most grabbed, most given.
- One grab per wallet per packet. No sign-in: your wallet lives in the browser.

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
| Connects QoreX | funding a packet |
| Hybrid-signed transaction | the QoreX funding send |
| Deployed on testnet | addresses below (to come) |

## Status

- Mechanics tested live on testnet (results to come).
- App, contracts and site: in progress.

## Credits

- Scaffolded with [create-qorechain-dapp](https://www.npmjs.com/package/create-qorechain-dapp) (fullstack-web template) and built on [`@qorechain/sdk`](https://github.com/qorechain/qorechain-sdk).
- Randomness from [Qtum'd](https://github.com/hungraw/qtum), used as an outside service.

## Licence

MIT
