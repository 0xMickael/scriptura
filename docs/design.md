# Design

The project explores one question: what happens to the properties of money when each tier
of today's monetary system becomes a token on a shared ledger? Each section below takes
one mechanism, states in a few lines how it works in reality, then how the contracts model
it, which test checks it, and what the model leaves out. [architecture.md](architecture.md)
describes how the result is built; [decisions.md](decisions.md) lists the technical
choices.

All amounts are whole euros; every token uses 6 decimals. The numbers are those of the
genesis state, which the deploy script reproduces exactly:

| | Bank A | Bank B |
|---|---|---|
| Central bank reserves (wCBDC) | 500,000 | 500,000 |
| Client deposits (DEP) | 4,000,000 (2,400,000 + 1,600,000) | 4,000,000 (2,400,000 + 1,600,000) |
| Reserve ratio | 12.5% | 12.5% |

The regulatory threshold is 10%. Each bank also carries a "loans" line of 3,500,000 so
that its balance sheet balances; it is a documented convention, not a token. The
stablecoin issuer starts empty.

## 1. Money as a chain of claims

**In reality.** Most money is not issued by the central bank. A bank deposit is a claim on
a commercial bank; the bank's reserves are a claim on the central bank, and only banks
hold them ([Bank of England, 2014](https://www.bankofengland.co.uk/quarterly-bulletin/2014/q1/money-creation-in-the-modern-economy)).

**In the model.** Three tokens follow that hierarchy:

| Token | Tier | Issued by | Who can hold it |
|---|---|---|---|
| wCBDC | central bank money | CentralBank | allowlisted banks only |
| DEP-A, DEP-B | deposits | each CommercialBank | that bank's registered clients only |
| sEUR | stablecoin | StableCo | anyone |

The holder rules are enforced in each token's transfer hook, so no path can bypass them.
Every balance that obeys a rule sits in a contract (bank reserves, the stablecoin's
reserves), never on an operator's account: an account can decide, but only a contract can
enforce.

*Checked by:* invariants 4 and 5 in [testing.md](testing.md).
*Simplified:* two banks, no cash, and central bank money fixed after genesis.

## 2. Why a euro at Bank A is worth a euro at Bank B

**In reality.** Deposits at two banks are claims on two different private companies. They
stay interchangeable because every payment between banks settles in central bank money,
through a real-time gross settlement system such as the Eurosystem's T2. The payment
message and the settlement are separate steps in separate systems. The BIS proposes to
bring tokenised central bank money and tokenised deposits onto one "unified ledger" so
that the two happen together
([BIS Annual Economic Report 2023, ch. III](https://www.bis.org/publ/arpdf/ar2023e3.htm)),
and [Project Agorá](https://www.bis.org/about/bisih/topics/fmis/agora.htm) prototypes it
with seven central banks and over forty firms.

**In the model.** A payment from a Bank A client to a Bank B client is one transaction in
`SettlementEngine`, which:

1. burns the payer's DEP-A, extinguishing Bank A's debt;
2. moves the same amount of wCBDC from Bank A's reserves to Bank B's;
3. mints DEP-B to the payee, a new debt of Bank B that its reserves have just funded.

Either all three legs happen or none does. A payment between two clients of the same bank
is a book transfer and moves no reserves. This is the unified-ledger idea at the scale of
one contract: messaging and settlement are the same transaction.

*Checked by:* invariants 2 and 7, and scenarios S1, S2 and S12 in [scenarios.md](scenarios.md).
*Simplified:* settlement is gross and immediate, with no netting, no intraday credit and
no liquidity-saving mechanism.

## 3. What actually stops a payment

**In reality.** A reserve ratio is a rule that supervisors monitor, not a check run on
every payment. A bank stops paying when it lacks the liquidity to settle, not when a ratio
is crossed. The model's 10% threshold is stylised: the euro area's actual minimum reserve
requirement is 1% ([ECB](https://www.ecb.europa.eu/mopo/implement/mr/html/index.en.html)),
but 10% lets a demonstration cross it with a few payments.

**In the model.** The two constraints are separate:

| Constraint | Trigger | Effect |
|---|---|---|
| Liquidity (hard) | the paying bank's wCBDC is lower than the amount | the payment reverts with `InsufficientReserves` |
| Ratio (soft) | the ratio falls below 10% | the payment goes through; the bank emits `ReserveRatioBreached` |

A bank is therefore healthy, stressed (below the threshold, still paying) or illiquid
(unable to settle the next payment). Illiquid is not insolvent: the balance sheet still
balances. From genesis, about 111,111 of net outflows take a bank below 10%. Because each
outflow lowers the published ratio, and anyone can read it, the signal that makes one
depositor leave is the same one every other depositor sees. That is the coordination
problem behind bank runs
([Diamond and Dybvig, 1983](https://doi.org/10.1086/261155)), and a public ledger makes
the signal faster, not weaker. Flagging a breach is itself permissionless:
`checkReserveRatio()` only states a public fact.

*Checked by:* scenarios S3 and S4.
*Simplified:* no interbank lending and no central bank credit, so an illiquid bank stays
illiquid; no deposit insurance.

## 4. A stablecoin backed by bank deposits

**In reality.** Fiat-backed stablecoins keep part of their reserves as bank deposits, which
ties them to the banks that hold those deposits. In March 2023, Circle had 3.3 billion
dollars of USDC reserves at Silicon Valley Bank when it failed, and USDC fell below
87 cents
([CNBC](https://www.cnbc.com/2023/03/11/stablecoin-usdc-breaks-dollar-peg-after-firm-reveals-it-has-3point3-billion-in-svb-exposure.html)).
MiCA sets a floor for deposits in a stablecoin's reserve: at least 30%, and 60% for
significant tokens
([art. 36](https://www.esma.europa.eu/publications-and-data/interactive-single-rulebook/mica/article-36-obligation-have-reserve-assets),
[art. 54](https://www.esma.europa.eu/publications-and-data/interactive-single-rulebook/mica/article-54-investment-funds-received)).

**In the model.** StableCo is a registered client of Bank A, and all its reserves are
DEP-A: a third link in the chain of claims, and a contagion channel on purpose. MiCA
diversifies precisely to limit this channel; the model maximises it to make it visible.

- **Supply follows reserves.** sEUR is minted only when deposits reach the vault, in the
  same transaction, and burned before deposits leave on redemption. There is no admin
  mint: an issuer whose reserves are off-chain needs a privileged minter, but here the
  contract can see the reserves, so issuance can be fully programmatic.
- **Proof of reserves is a read.** Coverage is two on-chain reads, not an attestation. The
  operator can only pause issuance.
- **Clients of the other bank.** When a Bank B client mints, the vault composes an
  interbank settlement in the same transaction: DEP-B is burned, wCBDC moves from B to A,
  DEP-A is minted to the vault, then sEUR to the client. Four token movements across all
  three tiers, atomically.
- **Contagion.** Freezing Bank A makes minting and redemption revert, while sEUR keeps
  moving between holders. A redemption that would need reserves Bank A no longer has
  reverts as a whole: the holder keeps their sEUR.

*Checked by:* invariant 3, and scenarios S6 to S9.
*Simplified:* always 1:1, no fees, and no market where sEUR could trade below par, so a
depeg shows up as blocked redemptions rather than as a price.

## 5. Intermediated and permissionless money

**In reality.** Tokenised deposits stay inside the regulated banking system; stablecoins
circulate freely. The BIS argues that stablecoins fall short on the singleness that
settlement in central bank money gives to deposits
([BIS, 2025](https://www.bis.org/press/p250624.htm)). The two forms also give different
answers to who can stop a payment.

**In the model.** The two forms sit side by side:

- **DEP is intermediated.** Only registered clients hold it, the bank can freeze it, and
  payments go through a relayer. It can be stopped at three levels: the registry, the
  freeze and the relayer.
- **sEUR is permissionless.** Anyone can hold it, and it keeps moving when its issuer is
  paused or its bank is frozen. It moves either by a signed EIP-3009 authorisation that
  anyone can submit, or by a plain transfer the holder pays for.

The relayer cannot stop a client either: the contracts accept a valid signed intent from
any sender, so a client can always submit it and pay the gas. Censorship by the relayer is
operational, never contractual. The real-world parallel is that settlement infrastructure
can stop: TARGET2 was down for almost ten hours on 23 October 2020
([ECB](https://www.ecb.europa.eu/press/pr/date/2020/html/ecb.pr201116~7b08f0a3c5.en.html)).

*Checked by:* scenarios S5, S9 and S10.
*Simplified:* the bank's registry is the only form of identity check.

## 6. Directions not built

The mechanics leave room for questions this version does not answer: a bank run driven by
agents that leave when their bank's ratio falls, a lender of last resort that turns
"illiquid" into "temporarily illiquid", an interbank market, an sEUR market whose price
can actually depeg, and banks on separate chains settling with the central bank's ledger.
They are possible next steps, not promises.

## Sources

- Bank of England, [Money creation in the modern economy](https://www.bankofengland.co.uk/quarterly-bulletin/2014/q1/money-creation-in-the-modern-economy), Quarterly Bulletin, 2014 Q1.
- BIS, [Blueprint for the future monetary system](https://www.bis.org/publ/arpdf/ar2023e3.htm), Annual Economic Report 2023, chapter III.
- BIS, [Next-generation monetary and financial system takes shape, based on a tokenised unified ledger](https://www.bis.org/press/p250624.htm), Annual Economic Report 2025, press release.
- BIS Innovation Hub, [Project Agorá](https://www.bis.org/about/bisih/topics/fmis/agora.htm).
- ECB, [Minimum reserves](https://www.ecb.europa.eu/mopo/implement/mr/html/index.en.html).
- ECB, [Independent review of the TARGET2 incident of 23 October 2020](https://www.ecb.europa.eu/press/pr/date/2020/html/ecb.pr201116~7b08f0a3c5.en.html), press release, 16 November 2020.
- Regulation (EU) 2023/1114 (MiCA), articles [36](https://www.esma.europa.eu/publications-and-data/interactive-single-rulebook/mica/article-36-obligation-have-reserve-assets) and [54](https://www.esma.europa.eu/publications-and-data/interactive-single-rulebook/mica/article-54-investment-funds-received), via the ESMA interactive single rulebook.
- D. Diamond and P. Dybvig, [Bank Runs, Deposit Insurance, and Liquidity](https://doi.org/10.1086/261155), Journal of Political Economy, 1983.
