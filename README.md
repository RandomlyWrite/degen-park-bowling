# Degen Park Games

Telegram Mini App game hub: one menu that opens Degen Park Lanes (bowling, 1 to 4 players, one phone or the whole group online), Degen Park Downhill and Degen Park Go Kart. Play chips only: no real money, no wallet.

- `server.js`: one Bun server. Serves `public/`, runs the online bowling games (the server rolls every ball), the Telegram bot webhook (`/bowl`, `/lanes`), the bowling group leaderboard, and the Downhill and Go Kart online boards.
- `public/index.html`: the Degen Park Games menu. `public/lanes/`: bowling. `public/games/downhill/`, `public/games/kart/`: the other two.
- Built by `degen-park-games/online/build.py` from the bowling repo plus the hub folder (sources live in Claude's project folder, not here).

## Railway variables
- `BOT_TOKEN`: from BotFather. Set it yourself in the Railway dashboard; never paste it in a chat.
- `APP_LINK`: the Mini App link from BotFather, like `https://t.me/YourBot/games`.
- `PUBLIC_URL`: this service's https address. `WEBHOOK_SECRET`, `ADMIN_SECRET`: random strings.
- `S3_*`: the `hub-files` bucket (game saves and boards), set as Railway references. Without it, saves go to `STORE_DIR` (default `./store`), which is wiped on every deploy.
- `ALLOW_GUEST=1` lets a browser play and post scores without Telegram (testing only; turn off for real use).

## Online boards
- Downhill: `POST /api/downhill/score`, `GET /api/downhill/top?board=all` (or `daily-YYYY-MM-DD`).
- Go Kart: `POST /api/kart/time`, `GET /api/kart/top?board=race-<track>` (also `lap-<track>`, `daily-<date>`).
- One best entry per Telegram player per board, top 50 kept. Scores are checked for range only, so a determined cheater could post a fake score.
