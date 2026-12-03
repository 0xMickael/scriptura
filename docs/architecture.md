# Architecture

How the system works, from the contracts to the hosted services. The reasons behind each
choice are in [decisions.md](decisions.md).

```text
contracts/   Solidity: 7 contracts, Foundry tests, deploy scripts
relayer/     Node + Fastify + viem: submits signed messages, pays the gas
indexer/     Ponder + Hono: contract events → history tables and a REST API
frontend/    React + wagmi/viem: static site, five dashboards
deployments/ the deployed addresses, read by the three services
```

```text
          wallet: signs messages, or sends transactions
                               │
                     front (static, Vercel)
            ┌──────────────────┼────────────────────┐
     POST /intent, /faucet  GET history       balance reads
            ▼                  ▼                     │
     relayer (Render)    indexer (Render) ─ Postgres (Neon)
            │                  ▲                     │
     submits, pays gas      events                   │
            ▼                  │                     ▼
       CentralBank·wCBDC  BankA·DEP-A  BankB·DEP-B  SettlementEngine  StableCo·sEUR
```

The chain is the only source of truth: the relayer keeps no state, and the indexer's
database can be rebuilt from the chain.

## Contracts

| Contract | Role |
|---|---|
| `CentralBank` | Allowlists banks, creates wCBDC, sets the 10% ratio threshold |
| `WCBDC` | Central bank money, held by allowlisted banks only |
| `CommercialBank` ×2 | Holds the bank's reserves and client registry; freezes; onboards visitors |
| `DepositToken` ×2 | DEP-A and DEP-B, held by the bank's registered clients only |
| `SettlementEngine` | Verifies payment messages; moves deposits within a bank, settles between banks |
| `StableCo` | Verifies mint and redeem messages; settles the deposits and mints or burns sEUR |
| `StableEUR` | sEUR, an open ERC-20 with transfers by signature (EIP-3009) |

Each institution deploys its own token in its constructor, so the token is born with its
institution as sole administrator. Contracts hold the powers over tokens; operator accounts
hold powers over their own institution only:

| Account | Can |
|---|---|
| Central bank operator | Allowlist banks, create wCBDC, set the threshold, wire the engine and StableCo |
| Bank operator | Register and remove clients, credit clients, freeze its bank |
| StableCo operator | Pause and unpause minting and redemption |
| Relayer | Call `onboard()` on each bank: register an address and credit it once, at most 1,000,000 |

Clients sign EIP-712 messages ("intents"); the relayer submits them, but the engine and
StableCo accept a valid intent from any sender. Each signing domain is bound to the chain and
the contract, and each has its own nonces: sequential for payments and for mint and redeem,
random for sEUR authorisations, as EIP-3009 requires. Intents expire after one hour. There
are no upgrade proxies.

## Flows

**Payment between banks.** The front builds a `PaymentIntent` with the payer's next nonce,
the wallet signs it, and the relayer submits `executeIntent`. In one transaction the engine
checks the deadline and the signature, uses the nonce, checks that the paying bank has the
reserves, burns DEP-A, moves wCBDC from Bank A to Bank B and mints DEP-B. Then it runs the
paying bank's ratio check, which can emit an alert but never blocks.

**Minting sEUR from Bank B.** StableCo composes the settlement:

```text
StableCo.mintFromIntent(intent, signature)    checks the signature and its own nonce
 ├─ engine.settleToStable(client, bankB, x)   callable by StableCo only
 │    └─ burn DEP-B · move wCBDC B→A · mint DEP-A to the vault
 └─ sEUR.mint(client, x)                       after the reserves arrived
```

Redemption is the mirror, with sEUR burned first. The engine fixes the vault's side of the
settlement itself, so a caller cannot redirect it. For a Bank A client the same call is a
transfer within the bank.

**Joining.** The **Join / get test euros** button calls `POST /faucet`. The relayer calls
`onboard()`, which registers the address and credits 100,000 test euros in one transaction,
and refuses an address that is already a client.

## Relayer

Fastify, zod and viem. It holds one private key, its own, used for gas and onboarding.

- At boot it loads `deployments/<chain>.json`, checks the RPC's chain id and its own address,
  and resumes its nonce from the pending count, so a transaction sent before a restart is
  not sent twice.
- `POST /intent` accepts a payment, a mint, a redemption or an EIP-3009 transfer.
  `POST /faucet` onboards. `GET /health` reports its balance and whether it is funded.
- Before sending, it returns the cached answer for an intent already seen, checks the
  signature, the deadline and the on-chain nonce, and simulates the call, turning a contract
  error into a 400 or 409. It sends one transaction at a time.
- On Sepolia: 3 onboardings per IP per day, 200 per day in total, 30 intents per IP per
  minute. Behind Render, the visitor's IP is three proxies back (`TRUST_PROXY=3`).

## Indexer

Ponder follows the engine, both banks, StableCo and sEUR from the deployment block, and fills
eight tables: payments, sEUR mints and redemptions, ratio alerts, freezes, client events,
current clients, sEUR transfers, sEUR holders. A small Hono API serves them:
`/payments`, `/stable-flows`, `/ratio-breaches`, `/bank-status`, `/clients`,
`/seur-transfers`, `/seur-holders`. `/ready` answers once the indexer has caught up.

On Sepolia it reads logs in ranges of 10,000 blocks, polls every 15 seconds, and uses two
RPC endpoints: a free Infura key, which keeps all logs but answers few requests per second,
and PublicNode, which is fast but keeps about two days of logs. Its database is Neon
Postgres. Each deployed commit uses its own schema, so a restarted instance resumes where it
stopped.

## Front

React with wagmi and viem. The connected address is matched to a role by reading the chain,
and one of five dashboards is shown: observer, client, bank operator, StableCo or central
bank. **Explore as** opens the others read-only. Balances and ratios come from the chain,
history from the indexer. At load the front calls the relayer and the indexer, which wakes
them on free hosting, and shows a banner until both answer, then a smaller note while the
indexer catches up.

## Hosting

| Part | Where | Notes |
|---|---|---|
| Front | Vercel, free plan | Static build of `frontend/` |
| Relayer | Render, free plan | Sleeps after 15 minutes without requests; holds the relayer key and an Alchemy URL |
| Indexer | Render, free plan | Same sleep rule; holds the indexer's RPC URLs and database URL |
| Database | Neon, free plan | Suspends when idle |

A sleeping service takes up to a minute to wake, and the indexer must then catch up on every
block it missed. On the free instance's 0.1 CPU this is slow: 28 hours of blocks took about
five minutes. A GitHub Actions workflow
([`wake-demo.yml`](../.github/workflows/wake-demo.yml)) therefore wakes the indexer every hour,
so a visitor's wake-up has at most about an hour of blocks to catch up, and checks once a day
that the relayer is up and funded.

## Deployment on Sepolia

Deployed on 1 December 2026 (chain id 11155111, block 12251668) with `make deploy-sepolia`,
which deploys, wires and seeds the starting state, then verifies every contract on Etherscan.
The addresses are committed in [`deployments/sepolia.json`](../deployments/sepolia.json).

| Contract | Address |
|---|---|
| CentralBank | [`0x9E2255664Ce3370dE34dbB422706753793c4D612`](https://sepolia.etherscan.io/address/0x9E2255664Ce3370dE34dbB422706753793c4D612#code) |
| wCBDC | [`0xc9f2585bCB5421201b5fD1dAa919ed6d75107afC`](https://sepolia.etherscan.io/address/0xc9f2585bCB5421201b5fD1dAa919ed6d75107afC#code) |
| Bank A | [`0x5EDEd1A3B06714739a5a65EE01A4E3d63Fc81069`](https://sepolia.etherscan.io/address/0x5EDEd1A3B06714739a5a65EE01A4E3d63Fc81069#code) |
| DEP-A | [`0xDa8E8365e84aEca478EbD62f6C4Ab0eE0DE1BDBc`](https://sepolia.etherscan.io/address/0xDa8E8365e84aEca478EbD62f6C4Ab0eE0DE1BDBc#code) |
| Bank B | [`0xA4acc937C56cDCe0f8efF6DBd3eAb7Ea9fe9163e`](https://sepolia.etherscan.io/address/0xA4acc937C56cDCe0f8efF6DBd3eAb7Ea9fe9163e#code) |
| DEP-B | [`0x10A9082300Ab0CFc893fE636468F3A90bcDF8149`](https://sepolia.etherscan.io/address/0x10A9082300Ab0CFc893fE636468F3A90bcDF8149#code) |
| SettlementEngine | [`0x7775539Ed3c03C8E54B6Fb0C2f39E051e8b8dACE`](https://sepolia.etherscan.io/address/0x7775539Ed3c03C8E54B6Fb0C2f39E051e8b8dACE#code) |
| StableCo | [`0xec55f2De8f17888c317DCDDd23C26414026B7602`](https://sepolia.etherscan.io/address/0xec55f2De8f17888c317DCDDd23C26414026B7602#code) |
| sEUR | [`0xFA1a865f1083C218Cf7C1ca2F11f5dCc10d500d0`](https://sepolia.etherscan.io/address/0xFA1a865f1083C218Cf7C1ca2F11f5dCc10d500d0#code) |

| Account | Address |
|---|---|
| Central bank operator (deployer) | [`0xDb4d72A11A9b981Aa7993571B138C7370f0882F7`](https://sepolia.etherscan.io/address/0xDb4d72A11A9b981Aa7993571B138C7370f0882F7) |
| Relayer | [`0x64ee32056602E60B1734505b6728328F736061F8`](https://sepolia.etherscan.io/address/0x64ee32056602E60B1734505b6728328F736061F8) |

Transactions on this deployment, sent from new wallets that held no Sepolia ETH; the relayer
submitted every one and paid the gas:

| Flow | Transaction |
|---|---|
| Payment from Bank A to Bank B: DEP-A burned, wCBDC moved, DEP-B minted | [`0xe53a…6ed7`](https://sepolia.etherscan.io/tx/0xe53a655a9e7ebe8ae692291e4dd3b95d98a9671294fe8b9f65f366f22ad16ed7) |
| Payment within Bank A | [`0x7b79…c7ad`](https://sepolia.etherscan.io/tx/0x7b79b97547a2e9c2d5edf30639564d1d3f6303aa769e6e6764413fe385e4c7ad) |
| sEUR minted by a Bank A client | [`0x5f5f…3b41`](https://sepolia.etherscan.io/tx/0x5f5fd8b791a2ff1ddd297d2c558f0cf00ccbf0eb858153cf128b469795803b41) |
| sEUR minted by a Bank B client: DEP-B burned, wCBDC moved B→A, DEP-A to the vault, sEUR minted | [`0xbf7b…de91`](https://sepolia.etherscan.io/tx/0xbf7b1241b86c9cd5e889629f0651c0b9b7459555677d39ba4ee3bc80ae1ade91) |
| sEUR redeemed by a Bank B client: the mirror, sEUR burned first | [`0x5857…5336`](https://sepolia.etherscan.io/tx/0x5857d6efe1a0802a309672f60eee436c192cd3911fad461947c00b072cc45336) |
| sEUR sent by signature (EIP-3009) | [`0x24a1…1c0c`](https://sepolia.etherscan.io/tx/0x24a197a54e2367e99fc95d49c084844fa285e60151ea85d969f8981aa4301c0c) |

## Keys and local runs

Each server role has its own key and there is no mnemonic. Clients appear in the
configuration as addresses only; their keys stay in their wallets. Only the relayer's key is
on a server. The Sepolia configuration lives in a gitignored `.env.sepolia`, checked by
`make check-sepolia-env` before any broadcast.

The whole stack also runs on a local Anvil chain, whose public test accounts are already in
`.env.example`. With Foundry, Node.js 20 or newer and GNU Make (Git Bash on Windows):

```sh
cp .env.example .env
(cd relayer && npm ci) && (cd indexer && npm ci) && (cd frontend && npm ci)
make anvil          # terminal 1
make deploy-local   # terminal 2, then: make relayer
make indexer        # terminal 3
make front          # terminal 4: http://localhost:5173
```
