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

## How due dates work

- The statement balance is what you owed on the statement day. Later purchases are not counted as due yet.
- A due date is flagged only if it passed with **no** payment recorded. The app does not know your minimum payment, so check your bank for that.
- The interest figure is a rough estimate: balance x APR / 12.

## Change the app

Edit the files, raise `VERSION` in `sw.js`, and upload again. Phones pick up the new version after the app is closed and reopened, sometimes twice.

Run the tests with `node --test`.
