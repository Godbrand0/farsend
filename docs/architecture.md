# Architecture

Farsend runs entirely in the browser. There is no Farsend server. The app talks directly to three services:

| Service | Used for |
|---|---|
| AnomaPay backend, `pay.v2.prod.heliax.app` | Chain settings now. Proofs and transactions later |
| AnomaPay indexer, `galileo.v2.prod.heliax.app` | Finding encrypted payments and checking which are spent |
| NEAR Intents 1Click, `1click.chaindefuser.com` | Tokens and prices for other chains |

None of the calls the app makes today needs an API key.

## Accounts

```mermaid
sequenceDiagram
  actor User
  participant App as Farsend
  participant Key as Passkey
  participant SDK as Anoma App SDK
  User->>App: Create account
  App->>Key: Create a passkey and ask for its PRF output
  Key-->>App: 32-byte secret
  App->>SDK: Derive the account keys
  SDK-->>App: Keyring and Pay Address
  App-->>User: Recovery code, then the account
```

- **The passkey holds the account.** The WebAuthn PRF extension returns the same 32 bytes every time for the same passkey and input.
- **The recovery code is that same secret** written in hex. Anyone who has it controls the account.
- **Nothing secret is stored.** Keys stay in memory until the page closes or the user signs out. The browser test checks that local and session storage stay empty.
- **Two fixed strings feed the derivation.** Changing either would change every address, so a test pins the result.
- **Passkeys belong to one domain.** Moving the site to a new domain means people need their recovery codes.

An AnomaPay account has four key pairs:

| Key | Job |
|---|---|
| Authority | Approves payments |
| Encryption | Opens payments sent to you |
| Discovery | Finds which payments are yours |
| Nullifier | Marks a payment as spent |

## Balance

1. Load BNB Chain's settings from the backend, so contract addresses aren't fixed in the code.
2. Ask the indexer for payments, using the discovery key. A new account gets a 401, so the app registers the key once and tries again.
3. Open the payments in the browser with the encryption key.
4. Drop any payment that fails these checks: chain, forwarder contract, transfer rules, token, owner and nullifier key.
5. Ask the indexer which are already spent, then add up the rest.

Step 4 matters because anyone could send data that opens correctly but isn't backed by real tokens.

The app trusts the indexer to report payments that are really on chain. Checking this against a BNB Chain node is on the roadmap.

## Routes

| Input | Recognised by |
|---|---|
| AnomaPay address | Length and checksum, using the SDK |
| 0x address | Format, plus checksum for mixed-case addresses |
| Solana address | Base58 text that decodes to 32 bytes |

Prices use NEAR Intents' `dry` mode, which creates no deposit address, so no money can move.

## Sending (designed, not built)

**On BNB Chain.** The SDK builds the transaction, the authority key signs it in the browser, and AnomaPay's backend creates the proof and submits it.

**To another chain:**

1. Create a fresh refund address and save its key, encrypted, before any money moves.
2. Get a firm quote and a deposit address from NEAR Intents.
3. Withdraw from AnomaPay to that deposit address.
4. Follow the payment until it is delivered or refunded.
5. If it's refunded, move the money from the refund address back into AnomaPay.

Each step is saved before the next begins, so a payment can continue after the page closes.
