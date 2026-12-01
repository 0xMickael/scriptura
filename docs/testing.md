# Testing

The monetary rules of [design.md](design.md) are written as seven invariants. Six are
checked by a fuzzing campaign after every random action; the seventh, replay protection,
by unit tests. Around them: 132 unit tests, 17 integration tests that run the
[scenarios](scenarios.md), and 65 tests for the relayer and the front.

## The seven invariants

| # | Invariant | Enforced by | Checked by |
|---|---|---|---|
| 1 | Central bank money stays at 1,000,000: payments move it, never create it | M0 is issued at genesis only | `invariant_M0SupplyConstant` |
| 2 | Deposits never cross banks without the same amount of central bank money moving, in the same transaction | the three legs of `_settle` | `invariant_SettlementCoupling` |
| 3 | sEUR is always fully backed: its supply never exceeds the vault's DEP-A | reserves in before minting, burn before reserves out | `invariant_StableCoverage` |
| 4 | Only allowlisted banks hold wCBDC | `WCBDC._update` | `invariant_OnlyBanksHoldM0` |
| 5 | Only a bank's registered clients hold its deposits | `DepositToken._update`, and no removal of a client with a balance | `invariant_OnlyClientsHoldDEP` |
| 6 | No intent or authorisation can be used twice | three nonce namespaces, deadlines and validity windows | unit tests (replay, gaps, expiry) |
| 7 | Payments conserve value: burned = moved = minted | `_settle` | `invariant_M1AggregateConstant` and the round-trip test |

Invariant 2 is checked in aggregate form: across both banks, deposits minus reserves stays
equal to the genesis loans line. A payment that moved deposits without reserves would shift
it.

Invariant 7 holds in the campaign because the fuzzer never credits clients. The system
itself allows a bank to create deposits by crediting a client, as lending does, so this is
a property of payments, not of every operation.

## The fuzzing campaign

[`Invariants.t.sol`](../contracts/test/invariant/Invariants.t.sol) drives a handler that picks
random actions with bounded amounts: payments within a bank, payments between banks, sEUR
mints, sEUR redemptions and bank freezes. After every action the six on-chain invariants
are checked.

- 128 sequences of 64 actions, about 8,000 actions in total.
- `fail_on_revert = true`: the handler only produces valid actions, so any revert is a bug,
  not noise to skip. The last run made 8,192 calls with no revert.
- Payments take the production path: clients sign real EIP-712 intents with their own keys,
  and a third account submits them.

`forge test` counts the campaign as one test.

## Unit and integration tests

| Suite | Tests | Covers |
|---|---|---|
| `test/unit/` | 132 | One file per contract: access control, holder rules, every custom error, settlement legs, nonces and replay, EIP-712 hashing, EIP-3009 windows and cancellation, onboarding caps |
| `test/integration/` | 17 | The scenarios: payments within and between banks, breach, illiquidity, freeze, same-bank and cross-bank mint and redeem, sEUR transfers, round trip |
| `test/invariant/` | 1 campaign | The six on-chain invariants above |

Per contract: SettlementEngine 29, CommercialBank 29, WCBDC 18, DepositToken 16,
CentralBank 15, StableEUR 13, StableCo 12.

## Off-chain tests

| Project | Tests | Covers |
|---|---|---|
| Relayer | 33 (vitest) | Intent validation and hashing against the contracts' digests, the idempotency cache, rate limits behind a proxy |
| Front | 32 (vitest) | Role resolution, health and coverage metrics, amount parsing, intent building, service probes |

The end-to-end flows (onboarding with a fresh wallet, payments within and between banks,
an sEUR mint) were run by hand against the Sepolia deployment, through the local stack.

## Running the tests

```sh
make test                       # Foundry: unit, integration, invariants
make fmt-check                  # forge fmt
cd relayer && npm test          # relayer
cd frontend && npm test         # front
```

There is no CI workflow yet: the suites run locally.
