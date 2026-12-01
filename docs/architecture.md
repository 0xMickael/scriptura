# Architecture

Seven contracts on Sepolia, and three off-chain services around them: a relayer that
submits signed intents and pays the gas, an indexer that turns events into history, and a
static front. [design.md](design.md) explains what the contracts model;
[decisions.md](decisions.md) explains the choices below.

```text
                    wallet: signs EIP-712 intents, or sends transactions
                                     │
                          front (static, Vercel)
              ┌──────────────────────┼──────────────────────┐
     POST /intent, /faucet        GET history            balance reads
              ▼                      ▼                      │
      relayer (Render)        indexer (Render) ◀─▶ Postgres (Neon)
              │                      ▲                      │
   submits, pays gas              events                    │
              ▼                      │                      ▼
   ┌────────────────────────────────────────────────────────────────┐
   │  Sepolia   CentralBank─wCBDC   BankA─DEP-A   BankB─DEP-B       │
   │            SettlementEngine    StableCo─sEUR                   │
   └────────────────────────────────────────────────────────────────┘
```

The chain is the only source of truth. The relayer keeps no state and rebuilds what it
needs at boot. The indexer's database is a projection of events that can be rebuilt from
scratch. The front stores nothing.

## 1. Contracts

Solidity 0.8.24, Foundry, OpenZeppelin v5, no upgrade proxies. Every token uses 6 decimals.

| Contract | Instances | Role |
|---|---|---|
| `CentralBank` | 1 | Allowlists banks, issues central bank money (at genesis only), sets the 10% ratio threshold |
| `WCBDC` | 1 | Central bank money; held by allowlisted banks only; `settle()` moves reserves between banks for the engine |
| `CommercialBank` | 2 | Holds the bank's reserves, its client registry and its freeze switch; onboards visitors |
| `DepositToken` | 2 | A bank's deposits (DEP-A, DEP-B); held by that bank's registered clients only; pausable by the bank |
| `SettlementEngine` | 1 | Verifies payment intents; runs book transfers within a bank and atomic settlement between banks |
| `StableCo` | 1 | The stablecoin vault: verifies mint and redeem intents, composes the settlement and the sEUR mint or burn |
| `StableEUR` | 1 | sEUR, an open ERC-20 with EIP-3009 transfers by signature |

**Each institution deploys its own token** in its constructor: CentralBank deploys wCBDC,
each bank its deposit token, StableCo its sEUR. The token is born with its institution as
sole administrator, so there is no moment when another account could hold its powers. The
engine is wired afterwards by each operator, and can be re-pointed if it is redeployed.

**Contracts hold the token powers; accounts hold powers over contracts:**

| Holder | Power |
|---|---|
| CentralBank (contract) | Allowlist banks, mint and burn wCBDC |
| SettlementEngine | Move reserves between banks; mint, burn and move deposits during settlement |
| Each CommercialBank (contract) | Credit its clients, pause its deposit token |
| StableCo (contract) | Mint and burn sEUR; no account can mint sEUR |
| Operator accounts | Act on their own institution: register clients, freeze, set the threshold, pause issuance |
| Relayer account | `onboard()` on both banks only: register and credit a visitor once, at most 1,000,000 |

**Routing.** A client's payment, mint or redemption is a signed EIP-712 intent that the
relayer submits; an institutional action is a transaction from the operator's wallet. The
engine and StableCo accept a valid intent from any sender. sEUR additionally moves by
plain `transfer()`.

**Signatures and replay.** Three EIP-712 domains, each bound to the chain id and the
contract address: `SettlementEngine` (payment intents), `StableCo` (mint and redeem
intents) and `Stable EUR` (EIP-3009 authorisations). Each has its own nonces: sequential
per payer in the engine, sequential per client in StableCo, random 32-byte values in sEUR
as EIP-3009 requires. Intents expire after one hour.

## 2. Flows

**Payment between banks.** The front reads the payer's next nonce, builds a
`PaymentIntent` and the wallet signs it. The relayer checks it and submits
`executeIntent`. In one transaction the engine checks the deadline, recovers the signer,
consumes the nonce, checks that Bank A's reserves cover the amount, then burns the payer's
DEP-A, moves wCBDC from Bank A to Bank B and mints the payee's DEP-B. It finally runs the
paying bank's ratio check, which may emit `ReserveRatioBreached` but never blocks.

**Minting sEUR from the other bank.** A Bank B client cannot send DEP-B to the vault,
which banks at A. StableCo composes the settlement instead:

```text
StableCo.mintFromIntent(intent, signature)      checks the signature and StableCo's nonce
 ├─ engine.settleToStable(client, bankB, x)     callable by StableCo only
 │    └─ burn DEP-B · move wCBDC B→A · mint DEP-A to the vault
 └─ sEUR.mint(client, x)                         reserves arrived first
```

Redemption is the mirror: sEUR is burned before deposits leave the vault. The engine forces
the vault's side of the settlement itself, so a caller cannot point it at another bank. For
a Bank A client the same call becomes a book transfer; StableCo has no branch for it.

**Onboarding a visitor.** The front's **Join / get test euros** card calls
`POST /faucet {address, bank}`. The relayer calls `onboard()`, which registers the address
and credits 100,000 in one call, capped on-chain and refused for an address that is
already a client.

**sEUR between holders.** Either the holder signs an EIP-3009 authorisation that the
relayer submits, or the holder calls `transfer()` and pays the gas.

## 3. Services

### Relayer

Node, TypeScript, Fastify, zod and viem. It holds one private key, its own, which pays gas
and carries the onboarding role; it cannot sign for anyone else.

- **Boot.** Loads `deployments/<chain>.json`, checks the RPC's chain id, checks that its key
  matches the recorded relayer address, resumes its nonce from the pending count (so a
  transaction sent before a restart is not sent twice), then watches its own balance.
- **Endpoints.** `POST /intent` (payment, mint, redeem or EIP-3009 transfer), `POST /faucet`,
  and `GET /health` (chain, addresses, balance, funded flag).
- **Before sending.** A cached answer for an intent already seen; signature and deadline
  checks; the on-chain nonce (`409 nonce_mismatch` if it moved); a simulation that turns a
  contract error into a 400 or 409; then a queue that sends one transaction at a time. All
  of this saves gas on doomed transactions. Authorisation itself is enforced on-chain only.
- **Limits.** On Sepolia: 3 onboardings per IP per day, 200 per day in total, and 30 intents
  per IP per minute. Behind Render the visitor's IP is three proxies back
  (`TRUST_PROXY=3`).

### Indexer

[Ponder](https://ponder.sh) 0.16 with a small REST API (Hono). It follows SettlementEngine,
both banks, StableCo and sEUR from the deployment block and writes eight tables: payments,
sEUR mints and redemptions, ratio breaches, freezes, client events, current clients, sEUR
transfers and sEUR holders.

| Endpoint | Filters |
|---|---|
| `GET /payments` | `account`, `bank`, `limit` |
| `GET /stable-flows` | `account`, `limit` |
| `GET /ratio-breaches` | `bank`, `limit` |
| `GET /bank-status` | `bank`, `limit` |
| `GET /clients` | `bank`, `active`, `limit` |
| `GET /seur-transfers` | `account`, `limit` |
| `GET /seur-holders` | `limit` |

Amounts are returned as decimal strings. `/health` answers as soon as the process runs;
`/ready` answers 200 once the indexer has caught up with the chain.

On Sepolia the indexer reads logs in ranges of 10,000 blocks and polls every 15 seconds,
through two RPC endpoints: a free Infura key, which keeps the full history but answers few
requests per second, and the public PublicNode endpoint, which is fast but keeps only about
two days of logs. Its database is a free Neon Postgres. Each deployed commit uses its own
schema (`c_<commit>`), so an instance that wakes up resumes where it stopped, and a new
commit rebuilds its tables from Ponder's RPC cache.

### Front

Vite, React, wagmi and viem. The connected address is resolved to a role by reading the
chain (`hasRole`, `isClient`), and one of five views is shown: observer, client, bank
operator, StableCo or central bank. The **Explore as** menu opens any view read-only; the
contracts reject an action from the wrong account anyway.

- Balances, reserves and ratios are read from the chain directly; history comes from the
  indexer.
- New events on the five contracts refresh every read; a 15-second poll is the fallback.
- Reads always target the deployment's chain, whatever network the wallet is on, and
  writes name the chain explicitly.
- Direct transactions are simulated first, so a contract error shows before the wallet
  opens. One action at a time: buttons stay disabled while a transaction is pending.
- At load, the front calls the relayer's `/health` and the indexer's `/ready`, which wakes
  them on free hosting, and shows a banner until both answer.

## 4. Hosting

| Part | Where | Plan | Notes |
|---|---|---|---|
| Front | Vercel | Hobby (free) | Static build of `frontend/`; `VITE_CHAIN`, `VITE_RELAYER_URL`, `VITE_PONDER_URL` set at build time |
| Relayer | Render, Frankfurt | Free | Sleeps after 15 minutes without requests; holds `RELAYER_PK` and an Alchemy URL |
| Indexer | Render, Frankfurt | Free | Same sleep rule; holds `PONDER_RPC_URL` and `DATABASE_URL` |
| Database | Neon, Frankfurt | Free | Suspends when idle, resumes on connection |

A sleeping service takes up to a minute to wake. A scheduled GitHub Actions workflow
([`wake-demo.yml`](../.github/workflows/wake-demo.yml)) wakes the indexer once a day, so
the blocks it has to catch up on stay within PublicNode's window, and fails if the relayer
runs low on gas.

| Consumer | RPC |
|---|---|
| Relayer, deployment | `SEPOLIA_RPC_URL` (Alchemy): few calls, no log queries |
| Indexer | `PONDER_RPC_URL`: Infura and PublicNode |
| Front | viem's public Sepolia endpoint, from the visitor's browser |

## 5. Deployment on Sepolia

Deployed on 1 December 2026 (chain id 11155111, first block 12251668) by
`make deploy-sepolia`, which deploys, wires and seeds the genesis state, then verifies
every contract on Etherscan. The addresses are committed in
[`deployments/sepolia.json`](../deployments/sepolia.json), which the relayer, the indexer and
the front read.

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

Reference transactions on this deployment:

| Flow | Transaction |
|---|---|
| Payment between banks: 52,481 DEP-A burned, wCBDC moved A→B, DEP-B minted | [`0xe53a…6ed7`](https://sepolia.etherscan.io/tx/0xe53a655a9e7ebe8ae692291e4dd3b95d98a9671294fe8b9f65f366f22ad16ed7) |
| Payment within Bank A: a book transfer, no reserves moved | [`0x7b79…c7ad`](https://sepolia.etherscan.io/tx/0x7b79b97547a2e9c2d5edf30639564d1d3f6303aa769e6e6764413fe385e4c7ad) |
| sEUR mint by a Bank A client: deposits to the vault, then 5,487 sEUR minted | [`0x5f5f…3b41`](https://sepolia.etherscan.io/tx/0x5f5fd8b791a2ff1ddd297d2c558f0cf00ccbf0eb858153cf128b469795803b41) |

## 6. Keys and local runs

No mnemonic exists anywhere: one seed would hold every secret and would let the backend
derive the clients' keys. Each server role has its own key; clients exist in the
configuration as addresses only, and their keys stay in their wallets. Only the relayer's
key lives on a server. The operator keys stay with whoever deploys.

Locally, `make anvil` starts a chain whose pre-funded test accounts are exactly the public
keys in `.env.example`, and `make deploy-local` writes `deployments/local.json`. The
Sepolia configuration lives in a separate, gitignored `.env.sepolia`, checked by
`make check-sepolia-env` before any broadcast.
