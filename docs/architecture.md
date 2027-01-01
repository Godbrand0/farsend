# Architecture

Farsend runs entirely in the browser. There is no Farsend server. The app talks directly to three services:

| Service | Used for |
|---|---|
| AnomaPay backend, `pay.v2.prod.heliax.app` | Chain settings, fees, proofs and transactions |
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
- **No keys are stored.** They stay in memory until the page closes or the user signs out. The only thing saved is the payment history, encrypted. The browser tests check that storage is empty for a new account and unreadable after payments.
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

## Payments on BNB Chain

These are built and tested against stand-in servers, not yet with real money.

**Deposit.** The wallet approves the exact amount for the Permit2 contract, then signs a message that covers this one deposit and expires after five minutes. AnomaPay submits it.

**Send or withdraw.** The SDK builds the transaction and the authority key signs it in the browser. AnomaPay's backend creates the proof and submits it. The fee is part of the transaction, so the app asks for the price again until the two agree, and refuses a fee above 0.50.

### Payments that survive a closed page

1. Before sending, the app saves an encrypted record in this browser. If it can't, it doesn't send.
2. The record lists the private payments being spent, and the exact ones the transaction will create for you, such as change.
3. After sign-in, unfinished payments are checked against AnomaPay's server and the indexer. Finding a payment the transaction created proves it went through, even if the server's reply never arrived.
4. Money in an unfinished payment stays set aside. If there's no trace of the payment after 30 minutes, it is marked as failed and the money is offered again.

The app never sends a payment again by itself. Trying again always needs a new review.

## Sending to other chains (built, switched off)

This passes tests with stand-in services. It stays off until a real payment shows that NEAR Intents accepts money arriving from AnomaPay's contract.

1. Derive a refund address from the account secret and the ID of the largest private payment being spent. Each transfer gets its own address, and there is nothing extra to back up.
2. Get a firm quote. The app refuses it if the recipient, refund address, token or amount differs from the request, if it needs a memo, or if less than 30 minutes remain.
3. The user reviews what the recipient gets, including the minimum. The price expires after five minutes.
4. Withdraw the exact amount from AnomaPay to the quote's deposit address.
5. Follow the payment until NEAR Intents reports it as delivered, refunded or failed. This continues after the page is closed and reopened.

**Refunds.** The money arrives at the refund address, which has no BNB for network fees. History shows that address and can reveal its key, so the user can import it into a wallet, add a little BNB and deposit again. The recovery code is enough to recreate the key, but the app doesn't yet search for refunds missing from this browser's history.

## Security policy

The production page includes a content security policy. It may only run its own code and contact AnomaPay's two servers and NEAR Intents.
