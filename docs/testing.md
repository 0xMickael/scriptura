# Testing

The rules the contracts must keep, and how the tests check them.

```sh
make test            # Foundry: 150 tests
cd relayer && npm test
cd frontend && npm test
```

132 unit tests, 17 integration tests and one invariant campaign. `forge test` reports 150:
it counts the campaign as one test.

## The invariants

| # | Property | Checked by |
|---|---|---|
| I1 | wCBDC stays at 1,000,000: payments move it, never create it | the campaign |
| I2 | Deposits never cross banks without the same amount of wCBDC moving, in the same transaction | the campaign |
| I3 | sEUR is always fully backed by StableCo's DEP-A | the campaign |
| I4 | Only allowlisted banks hold wCBDC | the campaign |
| I5 | Only a bank's registered clients hold its deposits | the campaign |
| I6 | No intent or authorisation can be used twice | unit tests: replay, gaps, expiry |
| I7 | Payments conserve value: deposits burned = wCBDC moved = deposits minted | the campaign and the round-trip test |

I2 is checked across both banks: deposits minus reserves must stay at its starting value, and
a payment that moved one without the other would change it.

I7 holds in the campaign because the fuzzer never credits clients. The contracts let a bank
operator create deposits by crediting a client, so this is a property of payments, not of
every operation.

## The invariant campaign

`test/invariant/Invariants.t.sol` drives five random actions with bounded amounts: a payment
within a bank, a payment between banks, an sEUR mint, an sEUR redemption, and freezing or
unfreezing a bank. It runs 128 sequences of 64 actions.

- **Every revert is a failure** (`fail_on_revert = true`). The handler only produces valid
  actions, so the campaign cannot pass by reverting quietly. The last run made 8,192 calls
  with none.
- **Payments take the real path.** Clients sign EIP-712 intents with their own keys and a
  third account submits them, as the relayer does.

## Suite map

| File | Tests | Focus |
|---|---|---|
| `unit/SettlementEngine.t.sol` | 29 | settlement within and between banks, signatures, nonces, expiry, submission by any account, StableCo-only entry points |
| `unit/CommercialBank.t.sol` | 29 | client registry, crediting, onboarding cap and one-shot rule, freeze, engine wiring, ratio alerts |
| `unit/WCBDC.t.sol` | 18 | allowlist on mint, transfer and settlement, burns from a removed bank, roles |
| `unit/DepositToken.t.sol` | 16 | client-only holders, pause on every path, roles |
| `unit/CentralBank.t.sol` | 15 | bank registry, wCBDC creation and burning, threshold |
| `unit/StableEUR.t.sol` | 13 | direct and signed transfers (EIP-3009), validity window, cancellation, replay |
| `unit/StableCo.t.sol` | 12 | mint and redeem intents, signatures and nonces, pause, no account can mint, coverage |
| `integration/Settlement.t.sol` | 8 | starting state, payment within a bank, payment between banks, alert below 10%, illiquid bank, freeze and unfreeze, round trip |
| `integration/Stablecoin.t.sol` | 9 | mint and redeem from both banks, redemption failing when Bank A has no reserves, coverage across mixed flows, freeze, both ways to send sEUR |
| `invariant/Invariants.t.sol` | 1 campaign | I1–I5 and I7 |

The relayer's 33 tests cover intent validation and hashing, the cache of recent intents and
the rate limits behind a proxy. The front's 37 tests cover role detection, ratios, amount
parsing, intent building, the service checks and what the wake-up banner shows.

The full flow was also run by hand against the Sepolia deployment, through the local stack
and the hosted demo, with new wallets holding no Sepolia ETH: joining each bank, paying
within and between banks, minting sEUR from both banks, redeeming it from Bank B, and sending
sEUR by signature. The transactions are listed in
[architecture.md](architecture.md#deployment-on-sepolia). There is no CI workflow: the suites
run locally.
