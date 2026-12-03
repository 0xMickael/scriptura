# Design decisions

Each decision, the alternatives considered and the reason. D1 to D10 were made while building
the first version (June and July 2026); D11 to D13 came with the public hosting
(December 2026). [architecture.md](architecture.md) describes how the result works.

**Goals:** enforce every monetary rule in a contract and check it with a test; let a visitor
use the demo without installing anything or holding test ETH.

**Non-goals:** lending, interest, a market price for sEUR, identity checks, production key
management.

## D1 — Each institution deploys its own token

CentralBank deploys wCBDC in its constructor, each CommercialBank its deposit token, StableCo
its sEUR. No account ever holds a token's powers, even for one block.

*Rejected:* deploying tokens first and granting roles afterwards, which leaves a window where
the deployer holds every power.

## D2 — Holder rules in the transfer hook

wCBDC accepts only allowlisted banks, and each deposit token only its bank's clients, checked
in the ERC-20 `_update` hook that every transfer, mint and burn goes through.

*Rejected:* ERC-1404 or ERC-3643. They standardise transfer restrictions for regulated
tokens, which is more than two holder rules need.

## D3 — A low ratio alerts, only missing reserves block

Settlement reverts only when the paying bank cannot cover the amount. Below the 10% threshold
it emits an event and goes through.

*Rejected:* blocking payments below the threshold. A ratio is monitored over time; what stops
a payment is liquidity.

## D4 — sEUR is minted only against reserves, all at Bank A

StableCo mints sEUR in the same transaction as the deposits arrive, and burns it before they
leave. There is no admin mint; the operator can only pause. All reserves are DEP-A.

*Rejected:* a privileged minter, which is needed only when reserves sit off-chain;
diversified reserves, which would hide the dependency on Bank A that the model shows.

## D5 — Signed intents that anyone can submit

Clients sign EIP-712 intents and the relayer submits them, but the contracts accept a valid
intent from any sender.

*Rejected:* letting only the relayer submit, which would let it block clients; having clients
send transactions, which would require test ETH from every visitor.

## D6 — Separate nonces per contract

Sequential nonces for payments and for mint and redeem, random ones for sEUR authorisations.

*Rejected:* one shared scheme. EIP-3009 requires random nonces, while sequential ones keep a
client's actions in order.

## D7 — One key per role, no mnemonic

Each operator and the relayer has its own key; clients exist only as addresses.

*Rejected:* one seed for every account, which would let the backend derive clients' keys and
sign for them.

## D8 — A narrow role for onboarding

The relayer holds `FAUCET_ROLE` on both banks: `onboard()` registers an address and credits
it once, at most 1,000,000.

*Rejected:* publishing test client keys, so anyone could act as anyone; giving the relayer the
operator role, so it could freeze banks.

## D9 — No database outside the indexer

The relayer rebuilds its state from the chain at boot. Its cache of recent intents can be
lost: a repeated intent then fails on its nonce.

*Rejected:* storing intents, which would duplicate what the chain already holds.

## D10 — Ponder and a small REST API for history

The indexer turns events into eight tables, and a Hono API returns plain JSON.

*Rejected:* reading event history from the browser on every visit, which is slow; Ponder's
generated GraphQL, which ties the front to table names.

## D11 — Free hosting that sleeps, with a banner

The front is on Vercel; the relayer and the indexer on Render's free plan, which sleeps after
15 minutes; the database on Neon. The front wakes the services at load and says so.

*Rejected:* always-on paid instances, about 10 to 15 dollars a month, for a demo visited a
few times a week.

## D12 — Two RPC endpoints for the indexer

A free Infura key keeps every log but answered too slowly on its own: a 281-block catch-up
stalled. PublicNode is fast but keeps about two days of logs. Together they serve every
range. An hourly wake-up keeps each catch-up short, which matters on the free instance's 0.1
CPU: 28 hours of blocks took about five minutes. Each deployed commit gets its own database
schema, so a restarted indexer resumes instead of rebuilding.

*Rejected:* Alchemy's free plan (10 blocks per log query), dRPC's free plan (no Sepolia), a
paid plan.

## D13 — Rate limits on the visitor's real IP

3 onboardings per IP per day, 200 per day in total, 30 intents per IP per minute. On Render
the visitor's IP is three proxies back, so the relayer trusts exactly three; a forged
`X-Forwarded-For` header is ignored, which I checked against the deployed relayer.

*Rejected:* trusting the first `X-Forwarded-For` entry, which any client can forge.
