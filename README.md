# scriptura

A simulation of money in two tiers, on the Sepolia test network. Central bank money,
deposits at two commercial banks and a stablecoin are all tokens, and a payment between
the two banks settles in central bank money within one transaction.

*Scriptura* comes from the French *monnaie scripturale*: money that exists as entries in
banks' books.

**Live demo: [scriptura-demo.vercel.app](https://scriptura-demo.vercel.app)**

![Observer dashboard: money by tier, each bank's reserve ratio, the stablecoin's reserves](docs/img/observer.png)

I built this project to learn on two sides at once: the EVM (Solidity contracts, signed
messages, a relayer, an indexer, a front end) and the economics of money (what a deposit
is, why banks hold reserves, what backs a stablecoin). I started it after an internship on
EVM blockchains at the Banque de France; it is a personal project, built from public
sources. It is a simplified simulation and does not model any real system.

## What it does

- **Three kinds of money.** wCBDC is central bank money and only banks hold it. DEP-A and
  DEP-B are deposits at two banks, held only by each bank's clients. sEUR is a stablecoin
  that anyone can hold, backed by deposits at Bank A.
- **Payments between banks.** Paying a client of the other bank burns deposits at one bank,
  moves the same amount of central bank money between the two banks and mints deposits at
  the other, in one transaction. A payment within one bank only moves deposits.
- **Reserves.** A payment fails only when the paying bank lacks the reserves to settle it.
  Falling below a 10% reserve ratio raises an alert, and a bank can be frozen.
- **No gas for visitors.** Visitors sign messages and a relayer submits them and pays the
  gas. The contracts check every signature, so the relayer cannot move anyone's money.

Left out on purpose: interest, lending, a market price for sEUR, identity checks.
[docs/design.md](docs/design.md) lists what the model simplifies.

## How it works

```text
  wallet ── signs ──▶ front ──▶ relayer ── submits ──▶ contracts on Sepolia
                        │                                     │
                        └─ history ◀── indexer ◀── events ────┘
```

Seven Solidity contracts handle the money; the relayer (Fastify) submits signed messages;
the indexer (Ponder) turns contract events into history; the front (React) reads balances
from the chain directly. The relayer and the indexer run on free instances that sleep when
idle, so the first visit after a quiet period waits about a minute, with a banner.
[docs/architecture.md](docs/architecture.md) has the details and the deployed addresses.

## Try it

On the [live site](https://scriptura-demo.vercel.app), the dashboard needs no wallet. To act:

1. Connect MetaMask on Sepolia. A new account works: you need no Sepolia ETH.
2. Click **Join / get test euros**, pick a bank, and receive 100,000 test euros.
3. Pay a client of the other bank and watch both banks' reserves move. Then mint sEUR.
4. Use **Explore as** to see the bank, issuer and central bank dashboards.

To run the tests (requires [Foundry](https://getfoundry.sh)):

```sh
git clone --recurse-submodules https://github.com/0xMickael/scriptura
cd scriptura && make test
```

## Tests

150 Foundry tests: 132 unit tests, 17 integration tests that replay each flow with numbers,
and an invariant campaign that checks six properties after every random payment, mint,
redemption or freeze, such as "a payment never creates central bank money" and "sEUR is
always fully backed". `forge test` counts the campaign as one test. The relayer and the
front add 65 tests. See [docs/testing.md](docs/testing.md).

## What I learned

- **A reserve ratio is not what stops a bank.** The euro area's reserve requirement is 1%,
  averaged over several weeks, and banks hold far more. What stops a payment is a lack of
  liquidity, so the contracts block only on missing reserves and merely report a ratio.
- **For an indexer, free RPC plans differ on log queries.** How many blocks one query may
  cover, and how far back logs are kept, mattered more than request quotas. Two free
  endpoints together did what neither did alone.
- **`forge script --resume` runs the script again.** After a resumed deployment, the file it
  wrote listed contracts that were never deployed. The transaction receipts were the source
  of truth.

## Documentation

| Document | Content |
|---|---|
| [docs/design.md](docs/design.md) | What the model represents and what it simplifies |
| [docs/architecture.md](docs/architecture.md) | Contracts, services, hosting, deployed addresses |
| [docs/decisions.md](docs/decisions.md) | Each design decision, the alternatives considered and why |
| [docs/testing.md](docs/testing.md) | The invariants and how the tests check them |
| [docs/threat-model.md](docs/threat-model.md) | What each key can do, threats and accepted risks |

## Feedback

This is a learning project. If you have a question, spot an error, or want to suggest a
different approach, please [open an issue](https://github.com/0xMickael/scriptura/issues).

## License

MIT, see [LICENSE](LICENSE).
