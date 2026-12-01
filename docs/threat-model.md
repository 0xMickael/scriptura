# Threat model

Scope: the contracts and the operated demo around them (relayer, indexer, hosting). This is a
testnet simulation with fictional money, so some trust assumptions are deliberate. Each
threat says whether it is ruled out by construction, mitigated or accepted.

## Actors

| Actor | Powers | If its key leaks |
|---|---|---|
| Central bank operator | Allowlist banks, create wCBDC, set the threshold, wire the engine and StableCo | Full control of the system. Accepted: it stands for the central bank |
| Bank operator | Register and remove clients, credit clients without limit, freeze its bank | Inflate or freeze its own bank; no effect on the other bank, wCBDC or sEUR |
| StableCo operator | Pause minting and redemption | Halt sEUR issuance; it cannot mint sEUR or move reserves |
| Relayer | Pay gas; onboard each address once, up to 1,000,000 | Spend its own test ETH and onboard addresses; it cannot sign for a client or freeze anything |
| Client | Sign intents over their own balances | Loss limited to that client |

## Threats

### T1 — Replayed or forged intents

*Structural.* Every intent is an EIP-712 signature bound to the chain and the contract, with a
nonce and an expiry; signatures are recovered with OpenZeppelin's `ECDSA`. A replayed intent
is refused by the relayer and, decisively, by the contract. Unit-tested: replay, nonce gaps,
expiry, tampered fields, wrong signer.

### T2 — The relayer refuses or goes down

*Mitigated:* the contracts accept a valid intent from any sender, so a client can submit their
own and pay the gas, and sEUR also moves by plain transfer. *Accepted:* without the relayer,
visitors without test ETH cannot act.

### T3 — Draining the relayer's gas

Every valid intent costs the relayer gas. *Mitigated:* 30 intents per IP per minute, 3
onboardings per IP per day and 200 per day in total; the relayer watches its balance, and the
daily workflow fails when it runs low. *Accepted:* many addresses behind many IPs can still
spend test ETH.

### T4 — Forging the client IP

The rate limits read the visitor's IP from `X-Forwarded-For`. *Mitigated:* the relayer trusts
exactly the three proxies in front of it on Render, so an address a client writes in the
header is ignored. Checked against the deployed relayer.

### T5 — Abusing onboarding

*Structural:* `onboard()` is capped and works once per address, whatever the relayer does.
*Accepted:* new addresses can be onboarded one after the other; each only adds capped test
deposits.

### T6 — Front-running a signed sEUR transfer

*Structural:* anyone can submit a `transferWithAuthorization`, but the signature fixes sender,
recipient and amount, and the nonce works once. `receiveWithAuthorization` requires the payee
to submit, and `cancelAuthorization` invalidates an unused authorisation.

### T7 — Calling privileged functions from the wrong account

*Structural:* every privileged function checks a role on-chain. The front hides buttons a
wallet cannot use, but that is only for comfort; a wrong call reverts.

### T8 — Things that look like findings but are the design

A bank operator can credit clients without limit, as lending creates deposits. A ratio below
10% does not block payments; only missing reserves do. sEUR has no admin mint on purpose.

## The operated demo

- **Keys.** Throwaway testnet keys. Only the relayer's key is on a server, in Render's
  environment settings; the operator keys stay with the deployer.
- **Visitor data.** The relayer logs each request with the visitor's IP address, in Render's
  logs. Beyond that, the demo keeps nothing about visitors that is not already public
  on-chain.
- **Services.** The demo depends on Vercel, Render, Neon and three RPC providers. An outage
  stops the demo or delays its history, but cannot move funds: the contracts enforce every
  rule, and the indexer can be rebuilt from the chain.

## What production would change

A hardware or encrypted keystore for every operator key, more than one relayer, monitoring
and alerting on the services, and identity checks before onboarding.
