# Threat model

A testnet simulation with fictional money, so this model covers what actually matters:
signature and replay safety, what each key can do if it leaks, and the services the demo
depends on. One rule holds throughout: authorisation is enforced on-chain, by roles and
signature checks. Every off-chain check only avoids spending gas on a transaction that
would fail.

## 1. Powers and worst cases

| Key | Powers | If it leaks |
|---|---|---|
| Central bank operator | Allowlist banks, issue and destroy central bank money, set the threshold, wire the engine and StableCo | Full control of the monetary system. Accepted: it models the sovereign |
| Bank operator (A or B) | Register and remove clients, credit clients without limit, freeze, wire its bank | Inflate its own deposits or freeze its bank. It cannot touch the other bank, central bank money or sEUR |
| StableCo operator | Pause and unpause issuance | Halt minting and redemption. It cannot mint sEUR or move reserves |
| Relayer | Spend its own gas; `onboard()` on both banks | Drain its own Sepolia ETH; onboard addresses once each, at most 1,000,000 test euros each. It cannot sign for a client, freeze or rewire anything |
| Client | Sign intents over its own balances | Loss limited to that client |

Powers shrink down the table, and the component exposed to the internet, the relayer,
holds the least. Only the relayer's key lives on a server; the operator keys stay with the
deployer.

## 2. Attack surfaces

**Replay and forged signatures.** Client authority is EIP-712, bound to the chain id and
the contract address, with three separate nonce namespaces and expiry on every intent.
Signatures are recovered with OpenZeppelin's `ECDSA`, which rejects malleable signatures. A
replayed intent is refused by the relayer and, decisively, on-chain. Unit tests cover
replay, nonce gaps, expiry, tampered fields and wrong signers.

**The relayer as a single point of failure.** Accepted and documented. Two properties limit
it: the contracts accept a valid intent from any sender, so a client can submit their own
and pay the gas; and sEUR moves by plain `transfer()` without any relayer. Real settlement
systems have the same shape: TARGET2 stopped for almost ten hours on 23 October 2020.

**Draining the relayer's gas.** Every valid intent costs the relayer gas. On the hosted
demo the relayer accepts 30 intents per IP per minute and 3 onboardings per IP per day,
with a cap of 200 onboardings a day in total. The relayer watches its own balance, and the
daily workflow fails when it runs low. Many addresses behind many IPs can still spend gas:
the cost is test ETH.

**Forged client IPs.** The rate limits key on the visitor's IP, read from
`X-Forwarded-For`. The relayer trusts exactly the three proxies in front of it on Render
(`TRUST_PROXY=3`), so an IP a client writes into that header is ignored. Checked with a
forged header against the deployed relayer.

**Onboarding abuse.** `onboard()` is capped and one-shot per address on-chain, whatever
the relayer does. New addresses can still be onboarded one after the other; each one only
adds capped test deposits, which the model treats as bank credit.

**Keys.** No mnemonic exists. One seed would hold every secret and let the backend derive
the clients' keys; separate keys keep the boundary cryptographic. The keys are throwaway
testnet keys in gitignored files and in Render's environment settings. An encrypted
keystore would be the next step for anything beyond a testnet.

**Front-end checks.** Role-gated panels and simulations improve feedback only. A privileged
call from the wrong account reverts on-chain.

**EIP-3009 front-running.** Anyone can submit a `transferWithAuthorization`, but the
signature fixes sender, recipient and amount, and the nonce is used once, so a front-runner
changes nothing. `receiveWithAuthorization` requires the payee to submit, and
`cancelAuthorization` lets a signer invalidate an unused authorisation.

**Things that look like findings but are the design.** Bank operators can credit clients
without limit, as lending creates deposits. A ratio breach never blocks a payment; only
missing reserves do. sEUR has no admin mint on purpose, to remove a trust assumption.

## 3. Dependencies

The demo relies on Vercel, Render, Neon and three RPC providers (Alchemy for the relayer,
Infura and PublicNode for the indexer). An outage takes the demo down or delays its history
but cannot move funds: the chain enforces every rule, and the indexer can be rebuilt from
it. A compromised RPC could lie to the indexer or the front about state; on a testnet with
fictional money this is accepted.

## 4. What the invariants defend

The seven invariants in [testing.md](testing.md) are the security specification in
executable form. An attack within this model would have to break one of them.

## 5. Out of scope

Ordering games and MEV on a testnet, gas-price griefing, contract upgrades (there are
none), oracles (there are none), and attacks that need a market for sEUR (there is none).
