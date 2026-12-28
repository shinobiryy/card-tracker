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
- To go back, pull the card down or double tap it.
- **Add** creates a card. Each card lists its payments; tap one to edit or delete it.
- Sample cards are temporary. Remove them or bring them back in **Settings**. They are left out of backups.
- A dot on **Settings** means it is time to back up.

## Card pictures

**Scan card** flattens a photo into the card design, on the phone only. Rub over the card number before saving it: pictures are included in backup files, which are not encrypted.

## How bills work

- **Billing day** is the day a bill closes. **Due day** is when it must be paid. The billing dates shown run from the day after one bill closes to the day the next one does.
- **Mark as paid** covers that one bill and records today's date. If the card has a balance, it becomes the amount paid and is cleared. Tap the payment to change its date or amount.
- A bill is late if its due date passed with no payment recorded.
- Amounts are in Philippine pesos.

## Change the app

Edit the files, raise `VERSION` in `sw.js`, and upload again. Phones pick up the new version after the app is closed and reopened, sometimes twice.

Run the tests with `node --test`.
