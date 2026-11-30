# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
- Primary: hackathon judges landing cold on the page. They grab the always-open bot packet within a minute, then try dropping their own packet.
- Secondary: people opening a shared packet link from a group chat, and senders making packets for their group.
- Desktop and phone get equal care.

## Product Purpose
Red packets with random shares on QoreChain. A sender drops QOR in a packet; anyone who finds it grabs a share of what is left. Each share is drawn by Qtum'd (verifiable randomness on QoreChain), so even the sender cannot tell how big it will be. Success: a cold visitor grabs, sees a share land, and drops a packet of their own.

## Positioning
- Every packet is its own sealed wallet: an EIP-7702 delegated account with post-quantum consent and its own EVM window; the browser drops the key after setup.
- Shares are drawn per grab by Qtum'd, about 8 s after the click.
- Leftovers go to a common pot, never back to the sender; the pot sponsors grabs (1 in 10, up to 10% of the unpromised pot).

## Operating Context
- QoreChain testnet (chain 9800). Funding a packet goes through QoreX (hybrid-signed tx); everything else is paid by the relay.
- In-browser wallet, no sign-in, stored in the browser with a warning.
- A bot keeps one open packet of about 2 QOR so there is always something to grab.

## Capabilities and Constraints
- Packet: gift amount, deadline (10 min / 1 h / 6 h), optional lock, short note.
- Each grab takes 5 to 30% of what is left. A packet ends at its deadline, at dust (0.001 QOR) or after 1,000 grabs; leftovers sweep to the pot 60 s after the deadline.
- Locks are a fun guard, not security. Templates: password, riddle, maths, emoji rebus, hidden word.
- Sponsored packets look only slightly different (colour, border or aura): no tag, same size, same place.
- Leaderboard: biggest single grab, most grabbed, most given.

## Brand Commitments
- Name: Qpack. Logo: the word "qp", decorated.
- Tagline: "Red packets with random shares on QoreChain."
- Centrepiece: a big 3D Vietnamese peach blossom (đào) tree; packets hang from it or from a board; a big + at the bottom middle to drop a packet.
- No Christmas, moon or dragon themes; not too Tết.
- Voice: plain and short; no hype, no "forever", no cringe lines.

## Evidence on Hand
- Live testnet contracts: Pot 0x13f6aa83e2d869f7c59fb3e35c167d2d8c26a3a6, relay at qpack-relay.linkdrop-raw.workers.dev.
- End-to-end run: shares of 0.119 and 0.054 QOR from a 1.04 QOR packet, paid about 6 s after each grab; leftovers swept to the pot.
- No users, testimonials or volumes yet; do not invent any.

## Product Principles
- The first thing a visitor can do is grab.
- Show the draw happening, then the share, plainly.
- Fewer elements; the tree carries the page.
- Every chain detail is true and checkable, shown only when asked.
