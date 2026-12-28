# Card Tracker

A private credit card tracker for iPhone. It runs as a Home Screen web app, works offline, and keeps all data on the device.

## Put it online (once)

1. Sign in at github.com and create a new **public** repository named `card-tracker`.
2. On the empty repository page, choose **uploading an existing file**.
3. Drag in everything from this folder, including the `icons` folder. Commit the changes.
4. Open **Settings > Pages**. Under **Build and deployment**, choose **Deploy from a branch**, then `main` and `/ (root)`. Save.
5. After a minute or two the page shows your link: `https://YOUR-USERNAME.github.io/card-tracker/`

The code is public. Your card data is never in it. Do not upload backup files there.

## Put it on each iPhone

1. Open the link in Safari.
2. Tap **Share**, then **Add to Home Screen**.
3. Always open it from the new icon. Data entered in a Safari tab may not appear in the app.
4. Open it once while online, wait a few seconds, then try it in airplane mode.

Each phone has its own separate data.

## Back up

**Settings > Back up now** creates a file. Save it to Files, then keep a copy off the phone. The file is not encrypted.
**Restore a backup** replaces everything on that device.

Back up before you remove the app from the Home Screen, since removing it can delete the data.

## Getting around

- Swipe up or down through the cards. Tap one to open it.
- To go back, pull down anywhere on the screen or double tap the card.
- Swipe from left to right for **Add card**, **Transactions** and **Settings**. In the last two, the same swipe goes back.
- **Transactions** lists the payments of all cards by month. Tap one to edit or delete it.
- Tap the open card once for **Edit card** and **Set reminder**.
- Below the open card, swipe left or right, or tap, to switch between **Details** and **Transactions**.
- **Settings > Name on cards** changes the name printed on every card. The starting name is in `config.js`, which is public. A changed name is saved only on the phone and in backup files.
- **Add** creates a card. Tap a payment to edit or delete it.
- Sample cards are temporary. Remove them or bring them back in **Settings**. They are left out of backups.
- A dot on **Settings** means it is time to back up.

## Card pictures

In **Add card**, **Choose your card** lists the pictures in `designs/`. A card without one uses a color. The pictures are public, so they must not show a real card number. The name on them is part of the picture.

## How bills work

- **Billing day** is the day a bill closes. **Due day** is when it must be paid. The billing dates shown run from the day after one bill closes to the day the next one does.
- **Mark as paid** covers that one bill and records today's date. If the card has a balance, it becomes the amount paid and is cleared. Tap **Date paid** or **Amount paid** to change them.
- A card with no balance shows its next billing date and has nothing to mark as paid. Add a balance to see its due date.
- A bill is late if its due date passed with a balance and no payment recorded.
- Amounts are in Philippine pesos.

## Reminders

- **Calendar:** Set reminder adds a monthly event with alerts 15, 10, 5, 2 and 1 days before the due date.
- **Notifications:** turn them on in **Settings**, from the Home Screen app. They are sent by a small Cloudflare Worker in `server/`, which stores an anonymous push address and a list of times, never card details. Its address and public key are in `config.js`, and the address must also be in the `connect-src` rule in `index.html`. The private key is only a Worker secret, `VAPID_PRIVATE`, never in this repository. After changing `server/`, run `npx wrangler deploy -c server/wrangler.jsonc`.

## Change the app

Edit the files, raise `VERSION` in `sw.js`, and upload again. Phones pick up the new version after the app is closed and reopened, sometimes twice.

Run the tests with `node --test`.
