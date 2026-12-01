# Scenarios

Twelve walk-throughs with numbers. Each one names the Foundry integration test that runs it
(`contracts/test/integration/`), and three link to a transaction on the live deployment.
They all start from the genesis state:

| | Bank A | Bank B |
|---|---|---|
| wCBDC reserves | 500,000 | 500,000 |
| Deposits | 4,000,000 (alice1 2,400,000 · alice2 1,600,000) | 4,000,000 (bob1 2,400,000 · bob2 1,600,000) |
| Reserve ratio | 12.5% | 12.5% |

The regulatory threshold is 10%, central bank money totals 1,000,000, and StableCo starts
empty. Amounts are whole euros.

## Payments

### S1 — Within one bank: a book transfer

alice1 pays alice2 200,000; both bank at A. alice1 goes from 2,400,000 to 2,200,000 and
alice2 from 1,600,000 to 1,800,000. Nothing else moves: Bank A's deposit supply, its
reserves, its ratio and central bank money are unchanged.

*Test:* `test_IntrabankPayment_MovesDepositsOnly`.
*On Sepolia:* a 124 DEP-A payment within Bank A,
[`0x7b79…c7ad`](https://sepolia.etherscan.io/tx/0x7b79b97547a2e9c2d5edf30639564d1d3f6303aa769e6e6764413fe385e4c7ad).

### S2 — Between banks: settled in central bank money

alice1 pays bob1 100,000. Three legs, one transaction:

| | Before | After |
|---|---|---|
| alice1 DEP-A | 2,400,000 | 2,300,000 (burned) |
| Bank A reserves | 500,000 | 400,000 |
| Bank B reserves | 500,000 | 600,000 |
| bob1 DEP-B | 2,400,000 | 2,500,000 (minted) |
| Bank A ratio | 12.5% | 10.25% (400,000 / 3,900,000, rounded down in basis points) |
| Bank B ratio | 12.5% | 14.63% (600,000 / 4,100,000) |

Central bank money moved but its total did not change. The paying bank's ratio falls and
the receiving bank's rises, because each side's reserves and deposits change by the same
amount. alice1 paid no gas.

*Test:* `test_InterbankPayment_SettlesInCentralBankMoney`.
*On Sepolia:* a 52,481 DEP-A payment to a Bank B client,
[`0xe53a…6ed7`](https://sepolia.etherscan.io/tx/0xe53a655a9e7ebe8ae692291e4dd3b95d98a9671294fe8b9f65f366f22ad16ed7).

### S3 — Below the threshold: flagged, not blocked

alice1 pays bob1 150,000. Bank A ends at 350,000 / 3,850,000 = 9.09%, below 10%. The
payment still settles; Bank A emits `ReserveRatioBreached(bankA, 909, 1000)` and is now
stressed. From genesis, net outflows above about 111,111 cross the threshold.

*Test:* `test_InterbankPayment_BreachesRatioAndStillSettles`.

### S4 — Out of reserves: the only hard stop

Payments drain Bank A's reserves to zero. The next payment to Bank B, even of 1, reverts
with `InsufficientReserves(bankA, 1, 0)`: Bank A is illiquid. A payment between two Bank A
clients still works, because a book transfer needs no reserves. The bank is illiquid, not
insolvent: its balance sheet still balances.

*Test:* `test_RevertWhen_BankIlliquid_IntrabankStillWorks`.

### S5 — Freeze: nothing moves, in either direction

Bank A's operator calls `freeze()`. Payments within Bank A stop, payments out of it stop
(the burn is paused), and payments into it stop too (the mint is paused). A rejected intent
consumes nothing, so the same signed intents go through after `unfreeze()`. Bank B is not
affected.

*Tests:* `test_Freeze_BlocksAllDepositMovementBothDirections`, `test_Unfreeze_ResumesSettlement`.

## The stablecoin

### S6 — Mint and redeem at Bank A

alice1 mints 100,000 sEUR: her DEP-A moves to the vault by book transfer, then 100,000 sEUR
is minted to her. Redeeming 40,000 runs the mirror, with the burn first. Coverage stays at
exactly 100%.

*Tests:* `test_MintSameBank_BookTransferThenIssue`, `test_RedeemSameBank_BurnThenBookTransfer`.
*On Sepolia:* a 5,487 sEUR mint by a Bank A client,
[`0x5f5f…3b41`](https://sepolia.etherscan.io/tx/0x5f5fd8b791a2ff1ddd297d2c558f0cf00ccbf0eb858153cf128b469795803b41).

### S7 — Mint from Bank B: four movements, one transaction

bob1 mints 100,000 sEUR. His deposits cannot move to a vault that banks at A, so the vault
composes a settlement:

1. 100,000 DEP-B burned from bob1;
2. 100,000 wCBDC moved from Bank B to Bank A;
3. 100,000 DEP-A minted to the vault;
4. 100,000 sEUR minted to bob1.

The reserves arrive before the sEUR is minted, so coverage never drops below 100%.

*Test:* `test_MintCrossBank_ComposesInterbankSettlement`.

### S8 — Redeem to Bank B, and when it fails

bob1 redeems 60,000 sEUR: the sEUR is burned, 60,000 DEP-A leaves the vault, wCBDC moves
from A to B, and 60,000 DEP-B is minted to bob1.

If Bank A has no reserves left, the move from A to B reverts. The burn happened earlier in
the same transaction, so it is undone too: bob1 keeps his sEUR. A stablecoin redemption is
only as liquid as the bank that holds the reserves.

*Tests:* `test_RedeemCrossBank_ComposesReverseSettlement`, `test_RevertWhen_RedeemCrossBank_BankAIlliquid`.

### S9 — Bank A frozen, sEUR still moving

With Bank A frozen, minting and redemption revert, because the DEP-A leg cannot move. sEUR
itself keeps circulating: alice1 sends 30,000 sEUR to bob1 while her bank is frozen.

*Test:* `test_FreezeBankA_BlocksMintRedeem_ButSEURStillFlows`.

### S10 — Two ways to send sEUR

The same 25,000 sEUR transfer, twice. With EIP-3009, alice1 signs an authorisation and the
relayer submits it and pays the gas. Directly, alice1 calls `transfer()` and pays the gas
herself; this works with the relayer offline.

*Tests:* `test_P2P_GaslessEIP3009_RelayerSubmits`, `test_P2P_DirectTransfer_HolderPaysOwnGas`.

## Safety

### S11 — Replay and ordering

Submitting the same signed intent twice returns the first answer from the relayer
(`idempotent: true`, same transaction hash). Bypassing the relayer does not help: the engine
rejects the used nonce on-chain. An intent with an outdated nonce is refused with
`409 nonce_mismatch` before any gas is spent. Sequential nonces also mean one pending
action per client at a time.

*Tests:* the replay, gap and expiry unit tests of `SettlementEngine`, `StableCo` and `StableEUR`.

### S12 — The round trip

Bank A's client pays 150,000 to Bank B, then receives 150,000 back. Every balance, supply,
reserve and ratio returns exactly to its genesis value: settlement moves value, it never
creates or destroys any.

*Test:* `test_RoundTrip_RestoresGenesisState`.
