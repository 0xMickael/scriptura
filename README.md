# scriptura

A simulation of the two-tier monetary system on the Sepolia test network: central bank
money, deposits at two commercial banks, and a stablecoin backed by those deposits, all as
tokens. A payment between the two banks settles in central bank money, in the same
transaction.

*Scriptura* comes from the French *monnaie scripturale*: money that exists as entries in
banks' books.

**Live demo: [scriptura-demo.vercel.app](https://scriptura-demo.vercel.app)**

![Observer dashboard: money by tier, each bank's reserve ratio, the stablecoin's reserves](docs/img/observer.png)

*The observer dashboard, readable without a wallet: money by tier, each bank's reserve
ratio and health, and the stablecoin's reserves.*

I started this project after an internship on EVM blockchains at the Banque de France. It
is a personal project, built from public sources, with no connection to the institution.
The question behind it: money today is a chain of claims, and what keeps a euro at one bank
equal to a euro at another is settlement in central bank money. What happens to those
properties when each tier becomes a token on a shared ledger, as the BIS proposes with its
"unified ledger"? This is a small, simplified model of that question, with two banks and
fictional money. It does not model any real system.

## What it does

- **Three tiers of money.** wCBDC is central bank money and only banks can hold it. DEP-A
  and DEP-B are deposits that only each bank's registered clients can hold. sEUR is a
  stablecoin anyone can hold.
- **Settlement in central bank money.** A payment from a Bank A client to a Bank B client
  burns the payer's deposits, moves the same amount of wCBDC between the two banks'
  reserves, and mints the payee's deposits, in one transaction. A payment within one bank
  is a book transfer and moves no reserves.
- **Reserves under stress.** Banks start with 12.5% reserves. Falling below the 10%
  threshold raises an alert but the payment goes through; only a bank without the reserves
  to settle stops paying.
- **A stablecoin backed by deposits.** The issuer is itself a client of Bank A. sEUR is
  minted only when deposits reach its vault, in the same transaction, and no admin can
  mint. Freezing Bank A blocks minting and redemption while sEUR keeps circulating.
- **No gas for visitors.** Clients sign EIP-712 intents, or EIP-3009 authorisations for
  sEUR, and a relayer submits them and pays the gas. The contracts check every signature
  again, so the relayer cannot move anyone's money.
- **Open onboarding.** Any wallet can join a bank and receive test euros, once per address
  and capped, through a narrow role the relayer holds on each bank.

Left out on purpose: interest and lending, money creation by credit, a lender of last
resort, a market price for sEUR, several chains, identity checks.
[docs/design.md](docs/design.md) explains each simplification.

## How it works

```text
  wallet ── signs intents ──▶ front (static) ──▶ relayer ── submits, pays gas ──▶ contracts
                                   │                                                  │
                                   └──── history ◀── indexer ◀────── events ──────────┘
```

Seven contracts, nine instances on Sepolia: CentralBank and its wCBDC, two CommercialBanks
that each deploy their deposit token, the SettlementEngine, and StableCo with its sEUR. The
relayer holds a single key, its own, and keeps no state. The indexer, built on Ponder, turns
events into history. The front reads balances straight from the chain.

The relayer and the indexer run on free instances that sleep when nobody uses them. The
first visit after a quiet period waits about a minute for them to wake, and the page says
so. Everything on-chain works in the meantime. [docs/architecture.md](docs/architecture.md)
covers the contracts, the services, the hosting and the deployed addresses.

## Try it

On the [live site](https://scriptura-demo.vercel.app), the dashboard needs no wallet. To
act:

1. Connect MetaMask on Sepolia. A brand-new account works: you need no Sepolia ETH, since
   the relayer pays the gas.
2. Click **Join / get test euros**, pick a bank, and receive 100,000 test euros.
3. Pay a client of the other bank and watch the settlement: your bank's reserves fall and
   the other bank's rise. Then mint some sEUR.
4. Use **Explore as** to open the bank, issuer and central bank dashboards read-only.

Each connection can onboard three wallets a day.

To run everything locally, you need [Foundry](https://getfoundry.sh), Node.js 20 or newer
and GNU Make. On Windows, use Git Bash.

```sh
git clone --recurse-submodules https://github.com/0xMickael/scriptura
cd scriptura && cp .env.example .env
(cd relayer && npm ci) && (cd indexer && npm ci) && (cd frontend && npm ci)
make anvil          # terminal 1: local chain
make deploy-local   # terminal 2: contracts and the genesis state, then:
make relayer        # terminal 2
make indexer        # terminal 3
make front          # terminal 4: http://localhost:5173
```

The local `.env` already holds Anvil's public test accounts for every role.

## Tests

150 Foundry tests: 132 unit tests, one file per contract; 17 integration tests that run the
[scenarios](docs/scenarios.md) step by step; and an invariant campaign that checks six
properties after each of about 8,000 random payments, mints, redemptions and freezes, such
as "a payment never creates central bank money", "sEUR is always fully backed" and "only
registered clients hold deposits". The campaign tolerates no revert, and `forge test`
counts it as one test. The relayer and the front add 33 and 32 tests. See
[docs/testing.md](docs/testing.md).

```sh
make test
```

## What I learned

- **A testnet changes under a deployed project.** Between the first deployment in July and
  the redeploy in December, Sepolia activated the Glamsterdam upgrade, which reprices state
  creation. Deploying one bank contract now costs 16.6M gas, against 2.4M under the
  previous rules, and deploying StableCo exceeds the 16.7M per-transaction cap yet goes
  through, because state creation is now metered apart from execution. I measured all of
  it on a fork of Sepolia before spending anything.
- **For an indexer, the RPC limit that matters is the log range.** Alchemy's free plan
  returns 10 blocks per log query, PublicNode keeps only about two days of logs, and a free
  Infura key alone answers too slowly for Ponder, which never slows below 3 requests per
  second. Together, Infura and PublicNode start the indexer in seconds. The endpoints I
  used in July no longer work at all: one provider moved Sepolia to paid plans, the other
  stopped answering.
- **Resuming a deployment runs the script again.** `forge script --resume` resends the
  saved transactions, but it also re-executes the script, which rewrote the deployment file
  with addresses that were never deployed. The broadcast receipts are the source of truth,
  and the committed file was rebuilt from them.

## Documentation

| Document | Content |
|---|---|
| [docs/design.md](docs/design.md) | The mechanisms the model explores, how the contracts answer them, what is simplified, and the sources |
| [docs/architecture.md](docs/architecture.md) | Contracts, roles, services, hosting, deployed addresses and reference transactions |
| [docs/scenarios.md](docs/scenarios.md) | Twelve walk-throughs with numbers, each run by a test |
| [docs/decisions.md](docs/decisions.md) | Each design decision, the alternatives considered and why |
| [docs/testing.md](docs/testing.md) | The seven invariants and how the suites check them |
| [docs/threat-model.md](docs/threat-model.md) | What each key can do, attack surfaces and accepted risks |

## Feedback

This is a simulation on a test network, with fictional money and test keys. It has not
been audited. If you spot an error or would design something differently, please
[open an issue](https://github.com/0xMickael/scriptura/issues).

## License

MIT, see [LICENSE](LICENSE).
