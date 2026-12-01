# Design decisions

Each decision, the alternatives considered and the reason. D1 to D12 were made while
building the first version (June and July 2026); D13 to D16 came with the redeploy and the
public hosting (December 2026). [architecture.md](architecture.md) describes how the result
works.

**Goals:** model settlement between two tiers of money and a deposit-backed stablecoin,
with every monetary rule enforced by a contract and checked by a test; let a visitor use it
without installing anything or holding test ETH.

**Non-goals:** lending, interest, credit creation, a market price for sEUR, identity checks,
production key management.

## On-chain

### D1 — Each institution deploys its own token

CentralBank deploys wCBDC in its constructor, each CommercialBank its deposit token,
StableCo its sEUR. The token is born with its institution as sole administrator, so no
account ever holds its powers, even briefly.

*Rejected:* deploying tokens separately and granting roles afterwards. It leaves a window in
which the deployer holds every power, and a missed revocation becomes permanent.

### D2 — Holder rules in the ERC-20 transfer hook

wCBDC accepts only allowlisted banks and deposit tokens accept only their bank's registered
clients, each enforced in a few lines of the token's `_update` hook, which every transfer,
mint and burn goes through.

*Rejected:* ERC-1404, which would standardise how a restriction is reported but not what it
is; ERC-3643, the production answer with identity claims and compliance modules, which
would add a large surface for a two-rule system. Both are the upgrade path for a regulated
deployment.

### D3 — A ratio breach is reported, only a lack of reserves blocks

Settlement reverts only when the paying bank cannot cover the amount. Falling below the
10% threshold emits `ReserveRatioBreached`, and anyone can call the check.

*Rejected:* blocking payments below the threshold. It conflates supervision with
liquidity, and it would hide the gradual stress the model is meant to show.

### D4 — No admin mint for sEUR

sEUR is minted only when deposits reach the vault, in the same transaction, and burned
before deposits leave. The operator can only pause.

*Rejected:* a privileged minter, as issuers whose reserves sit off-chain need. With
reserves on-chain, a minter would add a trust assumption and nothing else. Coverage is
tested as an invariant instead.

### D5 — StableCo keeps all its reserves at one bank

All reserves are DEP-A, so a problem at Bank A is a problem for sEUR.

*Rejected:* diversified reserves, as MiCA requires. More realistic, but it would dilute the
contagion channel the model exists to show.

### D6 — Signed intents, and an engine that accepts any sender

Clients sign EIP-712 intents and a relayer submits them. The engine and StableCo accept a
valid intent from anyone, so a client whose relayer refuses can submit it and pay the gas.

*Rejected:* letting only the relayer submit, which would make censorship contractual;
having clients send transactions themselves, which would require every visitor to hold test
ETH.

### D7 — Three nonce namespaces, kept separate

Sequential nonces for payment intents and for mint and redeem intents, random 32-byte
nonces for sEUR authorisations.

*Rejected:* one shared scheme. EIP-3009 requires random nonces, and sequential ones give
ordering and an easy "one action in flight" rule for the other two.

### D8 — Redeploy rather than upgrade

No proxy. A new version is a new deployment and a new `deployments/<chain>.json`.

*Rejected:* upgradeable proxies. They add an admin who can change every rule, which is the
opposite of what the contracts try to show.

## Off-chain

### D9 — No mnemonic; one key per server role, addresses only for clients

Each operator and the relayer has its own key. Clients appear in the configuration as
addresses; their keys stay in their wallets.

*Rejected:* an HD mnemonic. One seed would hold every secret, and it would let the backend
derive the clients' keys and sign as them.

### D10 — A narrow onboarding role instead of shared test accounts

The relayer holds `FAUCET_ROLE` on both banks: `onboard()` registers an address and credits
it once, at most 1,000,000.

*Rejected:* publishing test client keys, which would let any visitor act as any client;
giving the relayer the operator role, which would let it freeze banks.

### D11 — No database for the relayer

The relayer rebuilds its state at boot from the chain and the deployments file, and its
idempotency cache can be lost: a replayed intent then fails on its nonce.

*Rejected:* a database of intents. It would duplicate state the chain already holds and
add a failure mode.

### D12 — Ponder with a hand-written REST API

The indexer turns events into eight tables; a small Hono API returns plain JSON.

*Rejected:* scanning events from the browser on every load (slow, and it puts log queries
on the visitor's RPC); The Graph (a hosted dependency for one demo); Ponder's generated
GraphQL (ties the front to the schema's naming).

## Hosting

### D13 — Free tiers that sleep, and a front that says so

The front is on Vercel; the relayer and the indexer on Render's free plan, which sleeps
after 15 minutes; the indexer's database on Neon. The front wakes both services at load and
shows a banner until they answer. Everything on-chain works during the wait.

*Rejected:* paid always-on instances (about 10 dollars a month on Railway, 14 or more on Render) and
a single virtual server (cheaper, but its maintenance falls on me). A demo visited a few
times a week does not need to stay awake.

### D14 — Two RPC endpoints for the indexer

The indexer reads logs through a free Infura key and the public PublicNode endpoint, in
ranges of 10,000 blocks. Measured on Sepolia: Infura alone answers too few requests per
second for Ponder, which never slows below 3 per second, and stalled a 281-block catch-up;
PublicNode alone keeps only about two days of logs; together they catch up in seconds. A
daily wake-up keeps catch-ups inside PublicNode's window.

*Rejected:* Alchemy's free plan (10 blocks per log query); dRPC's free plan (no Sepolia); a
paid plan.

### D15 — One database schema per deployed commit

The indexer runs with `--schema c_<commit>`. When Render wakes or restarts the same commit,
Ponder resumes from its checkpoint; a new commit starts a fresh schema, rebuilt mostly from
Ponder's RPC cache.

*Rejected:* a fixed schema. Ponder refuses to reuse a schema after the indexing code
changes, so every code change would need a manual reset.

### D16 — Rate limits keyed on the visitor's IP, three proxies back

The relayer limits onboarding to 3 per IP per day and 200 per day in total, and intents to
30 per IP per minute. On Render the visitor's IP is three hops back (Cloudflare, Render's
proxy, the app), so `TRUST_PROXY=3`; I checked it with a forged `X-Forwarded-For` header.

*Rejected:* trusting the first `X-Forwarded-For` entry, which any client can forge; no
limits, which would let one script drain the relayer's gas.
