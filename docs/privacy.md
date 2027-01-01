# Privacy and its limits

Farsend hides **who is paying**. It can't hide everything, and this page says where it stops. Payments to other chains are built but switched off, so those parts describe how they will work.

## What the public can see

| Step | Visible on a public blockchain |
|---|---|
| Deposit into AnomaPay | Your wallet, the token and the amount |
| Payment to an AnomaPay address | That a payment happened, but not the sender, recipient or amount |
| Payment to a BNB Chain address | The recipient, token and amount, but not the sender |
| Payment to another chain | The amount leaving AnomaPay, and the recipient and amount on the other chain, but not the sender |

## What the services can see

| Service | Sees | Can it spend your money? |
|---|---|---|
| AnomaPay proving service | Sender, recipient, token and amount of payments it processes | No |
| AnomaPay indexer | Which payments belong to your account, but not what's inside them | No |
| NEAR Intents | The amount, the recipient and the refund address for payments to other chains | It handles the money while delivering it |
| Any of them | Your IP address when your browser connects | No |

Farsend itself has no server and collects no data.

## What stays in your browser

Payments you make are saved in the browser you used, encrypted with a key that only your passkey or recovery code can produce. Someone using that browser can tell that Farsend was used, but not which account, who you paid or how much. Clearing the site's data removes the list. Your money isn't affected, but let unfinished payments end first.

## How someone could still link you

- **Matching amounts and times.** If you deposit 137.42 USDT and someone is paid 137.42 a minute later, the link is easy to guess. Deposit round amounts and leave time between a deposit and a payment. The app warns you when a public payment is within 2% of something you added from this browser in the last day.
- **A small crowd.** Private payments hide among other private payments. Fewer users means weaker privacy.
- **Refunds.** A refund from another chain lands at a one-time public address. Sending BNB there from a known wallet links that wallet to the payment.
- **Telling someone.** Anyone who knows you made a payment can connect it to you.

## Keeping your account safe

- The recovery code gives full control of the account. Keep it offline and never type it into another website.
- If you lose both the passkey and the recovery code, nobody can recover the money.
- Farsend hasn't had a security audit.
