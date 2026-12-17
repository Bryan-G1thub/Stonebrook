# Break Tracker

Pulls your TikTok Shop orders during a live and tracks profit/loss per round.
You only type packs + price per pack. Paid orders add to the total by themselves;
unpaid ones show as pending; cancelled (failed payment) ones drop out.

## Run
Needs Node 18+.

    MOCK=1 node server.js     # test with fake orders, no TikTok needed
    node server.js            # real mode

Open http://localhost:3000. OBS overlay: http://localhost:3000/overlay (add `?round` for the current round). When login is on, add `?key=` — see below.

## Login
Set `PASSWORD` in `.env` to require a login. Leave it blank for local use; the server logs a warning and stays open.

Sessions last 30 days. Set `SESSION_SECRET` to sign the cookie, or leave it blank and one is written to `data/session_secret` so logins survive a restart.

OBS can't show a login page. Set `OVERLAY_KEY` and point the browser source at `http://localhost:3000/overlay?key=YOUR_KEY` (add `&round` for the current round). That page passes the key through to the live update stream.

Use the **Log out** link in the header, or open `/logout`.

## Connect TikTok Shop (once)
1. Copy `.env.example` to `.env` and paste in the App Key, App Secret and Service ID from Partner Center.
2. In Partner Center, set the app's redirect URL to `http://localhost:3000/auth/callback`.
   If it won't accept localhost: use any URL, then after authorizing copy the `code=` value
   from the address bar and paste it at http://localhost:3000/auth/code
3. Run `node server.js`, open http://localhost:3000/connect, approve with the shop's seller account.
   Tokens save to data/tokens.json and refresh on their own. Never share that file.

## During a stream
Start stream → set packs + $/pack → orders roll in → hit N (Next round) when you spin the next break.
Orders land in whichever round was live when they were placed. Use the dropdown on an order to move it.
Fee % = TikTok's cut, taken off paid sales. CSV button exports the stream.

Data lives in data/streams.json.
