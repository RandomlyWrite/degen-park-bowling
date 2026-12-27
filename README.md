# Degen Vegas Hub

Telegram Mini App game hub. The Degen Vegas lounge doors open onto a game floor; Degen Park Lanes (online bowling, 1 to 4 players) is the first game. The Lounge (group pot, wallet, donations) is a preview only: no real money, no contract calls.

- `server.js`: one Bun server. Serves `public/`, runs the bowling games (the server rolls every ball), the Telegram bot webhook (`/bowl`, `/lanes`) and the group leaderboard.
- `public/`: the hub (`index.html`, `app.js`, `styles.css`, `onchain.js`, `assets/`) and the bowling game (`lanes/`).
- Built from `/mnt/project-files/degen-park-bowling` with `python3 build-online.py` (source lives there, not here).

## Railway variables
- `BOT_TOKEN`: from BotFather. Set it yourself in the Railway dashboard; never paste it in a chat.
- `APP_LINK`: the Mini App link from BotFather, like `https://t.me/YourBot/hub`.
- `PUBLIC_URL`: this service's https address. `WEBHOOK_SECRET`, `ADMIN_SECRET`: random strings.
- `S3_*`: the `hub-files` bucket (game saves and leaderboards), set as Railway references.
- `ALLOW_GUEST=1` lets a browser play with `?guest=Name` (testing only; turn off for real use).

## Adding a game
Add a row to `GAMES` in `server.js` and its files under `public/<id>/`. The game floor lists it automatically.
