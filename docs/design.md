# Design

What the simulation represents, and what it simplifies. [architecture.md](architecture.md)
describes how it is built.

## Three kinds of money

| Token | Stands for | Held by |
|---|---|---|
| wCBDC | central bank money (reserves) | the two banks only |
| DEP-A, DEP-B | deposits at Bank A and Bank B | that bank's registered clients only |
| sEUR | a stablecoin issued by StableCo | anyone |

A deposit is a claim on a commercial bank, and only banks hold central bank money
([Bank of England, 2014](https://www.bankofengland.co.uk/quarterly-bulletin/2014/q1/money-creation-in-the-modern-economy)).
StableCo is itself a client of Bank A: its reserves are DEP-A. wCBDC and the deposit tokens
enforce their holder rule in their transfer hook, so no path can bypass it.

The deploy script creates the same starting state every time:

| | Bank A | Bank B |
|---|---|---|
| Reserves (wCBDC) | 500,000 | 500,000 |
| Deposits | 4,000,000, split between two clients | 4,000,000, split between two clients |
| Reserve ratio | 12.5% | 12.5% |

All amounts are whole euros; every token uses 6 decimals.

## Payments

A payment between two clients of the same bank moves deposits from one to the other, and
nothing else.

A payment between banks is one transaction in `SettlementEngine` with three steps: burn the
payer's deposits at their bank, move the same amount of wCBDC from that bank to the other,
mint deposits to the payee. Either all three happen or none does. This is how deposits at
two different banks stay worth the same: banks settle between themselves in central bank
money. In reality the payment and its settlement go through separate systems; here they are
the same transaction.

## Reserves

Two limits are kept apart:

- **Missing reserves block.** If the paying bank holds less wCBDC than the amount, the
  payment reverts with `InsufficientReserves`.
- **A low ratio only alerts.** If the ratio of reserves to deposits falls below 10%, the
  payment goes through and the bank emits `ReserveRatioBreached`. Anyone can trigger the
  check.

A bank is therefore healthy, stressed (below 10%, still paying) or illiquid (unable to settle
the next payment). From the starting state, about 111,111 of net outflows take a bank below
10%.

The 10% threshold is chosen so that a demo can cross it. In the euro area, the actual
reserve requirement is 1% of certain liabilities, averaged over a maintenance period of
about six weeks ([ECB](https://www.ecb.europa.eu/mopo/implement/mr/html/index.en.html)), and
banks hold far more than that. What stops a bank from paying is a lack of liquidity, which
is what the blocking rule models.

## The stablecoin

- **Minted against deposits only.** A client gives deposits to StableCo and receives the same
  amount of sEUR, in one transaction. Reserves arrive before sEUR is minted, and on
  redemption sEUR is burned before reserves leave, so sEUR is always fully backed. No account
  can mint sEUR; the operator can only pause minting and redemption.
- **Reserves at one bank.** All reserves are DEP-A, so sEUR depends entirely on Bank A. A
  real issuer would spread its reserves; concentrating them makes the dependency visible.
- **Clients of Bank B.** Their deposits cannot move to a vault at Bank A, so a mint also
  settles between the two banks, in the same transaction: DEP-B is burned, wCBDC moves from B
  to A, DEP-A is minted to the vault, then sEUR to the client.
- **When Bank A freezes,** minting and redemption stop, but sEUR keeps moving between
  holders. A redemption that Bank A cannot settle reverts entirely, burn included, so the
  holder keeps their sEUR.

## Deposits and sEUR side by side

Deposits can be stopped three ways: only registered clients hold them, the bank can freeze
them, and payments go through the relayer. sEUR can be held by anyone and moves either by a
signed authorisation (EIP-3009) that anyone can submit, or by a plain transfer.

The relayer cannot block a client for good: the contracts accept a valid signed message from
any sender, so a client can submit their own and pay the gas.

## What the model leaves out

- Interest, lending and credit. A bank operator can credit a client, but nothing models a
  loan.
- Central bank lending, so an illiquid bank stays illiquid, and an interbank market.
- A market price for sEUR: it is always worth exactly one euro of deposits.
- Fees, deposit insurance, identity checks.
- More than two banks. The 1,000,000 wCBDC created at the start is a convention of the
  demo: the central bank operator could create more, and the tests check that payments
  never do.
