# AI usage

I built Qpack alone, with Claude Code (Anthropic, Opus models) as the coding agent, in about two days. Same as my other entry Qtum'd, I used it like a fast engineer on my team: it wrote most of the code, and I set the direction, the rules and the bar, then checked what came back.

## How I worked with it

- **Rules before code.** The agent works from my own instructions file: small code, very few comments, few tests that each catch a real bug, testnet only, never commit keys. So every session starts from the same bar.
- **Test the mechanic on chain first.** Before any design, I had the agent try the whole packet idea on testnet with throwaway accounts: EIP-7702 delegation, an EVM window that caps what can leave, a Qtum'd callback paying out through that window, and a sweep after the deadline. Only after that worked live did we build the app.
- **Design from live previews, not descriptions.** Every look was picked from 2 to 3 live HTML previews of the real 3D tree, then refined over 13 rounds of my corrections.
- **Separate agents to check.** One Opus agent audited the app and found 9 bugs, which I verified before the fixes went in. Another gave a second opinion on the video before its last polish.

## Where I steered it

| What the AI did first | What I said | What changed |
|---|---|---|
| Proposed a Christmas advent calendar of codebreaking puzzles | Judges will only look at the end, and the puzzle idea is close to one I already dropped | Red packets on a Vietnamese peach blossom tree, no Christmas, moon or dragon look |
| Proposed a passkey wallet | No passkeys | A wallet made in the browser on demand from 24 words, with a warning and an export |
| Split each packet into a fixed number of envelopes | Simpler if each grab just takes a random share of what is left | Each grab gets 5 to 30% of what is left, drawn by Qtum'd |
| Gave the "luckiest" grabber of each packet the next sponsored packet | Too many rules | Every grab has a 1 in 10 chance of a voucher from the common pot |
| Showed a folk woodblock print style first | Picked the misty orchard morning instead | The tree in mist, one light only |
| Made grass from thousands of single blades | Looked odd and bald | Painted tufts on crossed cards, packed round the trunk |
| Spawned falling petals on a ring above the crown | They fall from empty air | Each petal starts at a real blossom ([fd16890](https://github.com/hungraw/qpack/commit/fd16890)) |
| Added a small reader under the tree | No | Removed ([e6ef66c](https://github.com/hungraw/qpack/commit/e6ef66c)) |

## How the work was checked

1. **Live testnet runs.** Deposit, withdraw, drop, grab, locked grab with a wrong and a right answer, grab after the deadline, sweep and vouchers were all run on testnet with real transactions.
2. **Tests that catch real bugs.** 13 contract tests, including a fuzz test on the 5 to 30% share and an invariant run of 128,000 random calls. Each test was checked by breaking the line it covers and seeing it fail.
3. **Measured speed.** Frame time is measured with a benchmark, not by eye; the first download went from 804 KB to 160 KB gzipped.
4. **QCAI.** Run on the final Pot source; every finding answered in [docs/audit](docs/audit/README.md).

## What the AI got wrong, and how it was caught

- **Vouchers failed silently.** QoreChain's `ecrecover` returns nothing for a wallet with a post-quantum key unless that wallet has an EVM window open, and the error was swallowed by an empty `.catch`. Found when a voucher never landed; fixed by opening a short window first ([d88cfef](https://github.com/hungraw/qpack/commit/d88cfef)).
- **A packet on two branches.** A refresh during sealing could hang the same packet twice ([1bcf4c9](https://github.com/hungraw/qpack/commit/1bcf4c9)).
- **A long question broke a paid drop.** The relay cut notes at 280 characters, which broke the signed registration after the packet was already funded ([b1e4e4f](https://github.com/hungraw/qpack/commit/b1e4e4f)).
- **Too heavy a tree.** Blossoms were 80% of 265k triangles. Painted cards looked better at 39k ([ee7392c](https://github.com/hungraw/qpack/commit/ee7392c)).
- **"Done" before it was done.** A toast fired before the packet showed, because the RPC lags behind the relay's receipt. Now it waits until the read side catches up.

## What stayed with me

- The idea, every design decision and what ships.
- All logins, wallet approvals, deploys and QCAI runs. Keys stay in local files the AI never commits.
- The final wording on screen and in the docs.
- The video: the AI filmed the live site frame by frame and built the rest in code, and I picked the voice and decided every cut, zoom, caption and effect, over eight rounds of feedback.

## Tools

Claude Code, QCAI, ElevenLabs (site sound effects, video voice), Foundry, three.js, viem, `@qorechain/sdk`, Cloudflare Pages and Workers, Remotion.
