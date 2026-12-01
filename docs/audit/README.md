# QCAI audit

QoreChain's AI auditor, run once on the flattened Pot source. `contracts/src` has not changed since commit 6ffdfb3, and the deployed Pot (`0x13f6aa83e2d869f7c59fb3e35c167d2d8c26a3a6`) is built from it.

| | |
|---|---|
| Audit ID | QCAIA-1796153429059-D5F56C75 |
| Date (UTC) | 2026-12-01 19:30 |
| Score | 65/100, high risk |
| Report | [qcai-report.html](qcai-report.html) ([original](https://qorechain-audit-reports-362958365954.s3.amazonaws.com/audits/QCAIA-1796153429059-D5F56C75/report.html)) |

- File: [Pot.flat.sol](Pot.flat.sol), from `forge flatten src/Pot.sol`
- SHA-256: `83f4b97ed958c127dd141d3a4ca263fa5cc48637a3d7a718086625a0cd086025`
- Setting: Ethereum (EVM/Solidity), where quantum readiness is not scored

## Findings

No finding needed a code change.

| Severity | Finding | Answer | Test |
|---|---|---|---|
| Critical | Reentrancy in `Packet.pay()` | Only the Pot may call `pay`, and only from `onRandom`, which deletes the pending grab before paying. A grabber calling back in finds nothing left to answer, and cannot grab the same packet again because `grabbed` was set at grab time. | `test_onlyQtumdAnswersAndEachAnswerOnce`, `test_grabberThatRefusesPaymentDoesNotJamTheDraw` |
| High | `onRandom()` access control | It does check `msg.sender == qtumd`, and Qtum'd's address is immutable. Trusting Qtum'd to answer is the design; Qtum'd's own security is in [its repo](https://github.com/hungraw/qtum). | `test_onlyQtumdAnswersAndEachAnswerOnce` |
| High | Overflow in the share | The share is at most 30% of the packet's balance, which is far below any overflow, and Solidity 0.8 reverts on overflow anyway | `test_fuzz_shareStaysWithinFiveToThirtyPercent` |
| Medium | Unchecked external calls | On purpose in one place: `pay` sits in `try/catch` so a grabber that refuses payment cannot jam the draw, and the `Paid` event records `ok = false`. `sponsor` and `sweep` require success. | `test_grabberThatRefusesPaymentDoesNotJamTheDraw` |
| Medium | Front-running `grab()` | There is no queue to jump: each grab draws its own share of what is left, so order only decides who grabs first, which is the game. A locked packet's answer signs the grabber's own address, so a copied answer pays nobody else. | `test_lockedAnswerPaysOnlyTheGrabberItWasSignedFor` |
| Low | Unbounded mappings | No code loops over a mapping, so their size never affects gas. | |
