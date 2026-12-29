# Farsend

**Pay anyone, on any chain, without showing them your wallet.**

Farsend is a private payments app built on [AnomaPay](https://anomapay.app) and BNB Chain. You sign up with a fingerprint or face, get a private account, and pay people wherever they are: on AnomaPay, on BNB Chain, or on chains such as Base and Solana.

Built for the [BNB Chain Privacy Hackathon](https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon), AnomaPay track.

> **Early draft.** You can create an account, see your private address and balance, and check live routes and prices. Deposits and sending aren't built yet, so **don't put money in**.

![Farsend's welcome screen, with an airmail envelope whose return address is blacked out](docs/images/welcome.png)

## The problem

When you pay someone from a normal crypto wallet, you hand them your address. From then on they can look up your balance, your income and everyone else you've paid. A bank transfer doesn't do that.

AnomaPay fixes this for payments between AnomaPay users. But most people you need to pay aren't on AnomaPay, and many aren't on BNB Chain.

## The idea

Keep your money in a private AnomaPay account and pay out from there. Farsend looks at the address you paste and picks the route:

| You're paying | Route | Sender | Recipient | Amount |
|---|---|---|---|---|
| An AnomaPay address | Private transfer inside AnomaPay | Hidden | Hidden | Hidden |
| A normal BNB Chain address | Withdrawal from AnomaPay | Hidden | Public | Public |
| An address on another chain | Withdrawal, then [NEAR Intents](https://docs.near-intents.org) delivers it | Hidden | Public | Public |

The app shows what will be public before you pay. "Hidden" means hidden from people reading the blockchain. [Privacy and its limits](docs/privacy.md) explains what the services involved can see.

![The send screen, showing a 20 USDT payment to Base with a live price](docs/images/send.png)

## What works today

| Feature | Status |
|---|---|
| Create an account with a passkey | Working, tested with a simulated passkey |
| Sign back in, or restore with a recovery code | Working |
| Private AnomaPay address for receiving | Working |
| Private balance on BNB Chain | Working for empty accounts, not yet tested with real money |
| Address detection and route choice | Working |
| Live prices to Base, Arbitrum, Ethereum, Optimism, Polygon and Solana | Working, price check only |
| Deposit from a wallet | Next |
| Private send and withdrawal | Next |
| Sending to other chains, with refunds | Planned |

See the [roadmap](docs/roadmap.md) for the order of work.

## How it works

```mermaid
flowchart LR
  P[Passkey] --> K[Account keys, in the browser]
  K --> A[AnomaPay private balance on BNB Chain]
  A -->|AnomaPay address| R1[Private transfer]
  A -->|BNB Chain address| R2[Withdrawal]
  A -->|Other chain| N[NEAR Intents] --> R3[Base, Solana and others]
```

1. **Account.** Your passkey recreates a 32-byte secret whenever you sign in. The [Anoma App SDK](https://github.com/anoma/anoma-app-sdk) turns it into your AnomaPay keys. Farsend has no user database and doesn't save the secret.
2. **Balance.** AnomaPay's indexer returns encrypted payments. Your browser opens them, rejects any that don't match what AnomaPay would create, and adds up what's unspent.
3. **Route.** The address decides the route. For other chains, the app asks NEAR Intents for a live price.

Accounts, balances, routes and prices work today. The payments themselves are designed but not built yet. The [architecture notes](docs/architecture.md) cover each part in detail.

## Run it

You need Node 22 or later and [pnpm](https://pnpm.io). There are no keys or settings to add.

```bash
git clone https://github.com/Godbrand0/farsend.git
cd farsend
pnpm install
pnpm dev
```

Open http://localhost:5173. Use a browser and passkey provider that support the WebAuthn PRF extension. If yours doesn't, the app tells you.

AnomaPay has no BNB Chain testnet, so the app connects to mainnet. Nothing in this version can move money.

## Test it

```bash
pnpm test        # unit tests
pnpm typecheck
pnpm build
pnpm e2e         # full sign-up in a real browser
```

`pnpm e2e` opens Brave on macOS by default. To use another Chromium browser, set its path:

```bash
BROWSER_PATH="/path/to/chrome" pnpm e2e
```

It creates an account with a simulated passkey, signs in again, restores from the recovery code, reads the live balance and fetches a live price.

## Project layout

```
src/lib/account.ts   Passkey sign-up, sign-in and recovery
src/lib/anoma.ts     AnomaPay settings, payments and balance
src/lib/route.ts     Address detection, route choice and prices
src/ui/              Screens
test/                Unit tests
e2e/                 Browser test
docs/                Architecture, privacy and roadmap
```

## Built with

- [Anoma App SDK](https://github.com/anoma/anoma-app-sdk) 2.0.1 for keys, addresses and private payments
- [NEAR Intents](https://docs.near-intents.org) for other chains
- [viem](https://viem.sh), React, Vite and TypeScript

Farsend is an independent project. It isn't made or endorsed by Anoma, NEAR or BNB Chain, and it hasn't had a security audit.

## License

[MIT](LICENSE)
