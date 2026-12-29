# Are You a Human? 👽🧑

A multiplayer social-deduction game. Humans are disguised as aliens hiding
among real aliens. Collect clues, do alien missions to earn a power, call
emergency meetings, and **Reveal** the humans before time runs out.

- 3–10 real players, no bots. Host creates a lobby and shares the 6-letter
  code (or the invite link). Everyone picks a name and one of 15 colors.
- 3 planets (Zorvia ❄️ / Lunaris 🌙 / Nebulon ✨), each a circular 3-floor
  base with its own theme and room shapes.
- Match time 5/8/10/12/15 minutes. Humans: 1 with ≤4 players, 1–2 with
  5–7, 2–3 with 8–10.
- Secret roles and powers (the server never sends them to other players),
  fog of war, truthful clues, 6 missions, one power per player per match
  (Reflect / Shield / Speed / Invisible), emergency meeting + final vote.
- Works on phones (landscape appears immediately, joystick) and computers
  (WASD / arrow keys).

## Run locally

```bash
npm install
npm start          # http://localhost:3000
```

Open the page in 3+ browser tabs/phones on the same network to play.
Run the simulated-multiplayer test (server must be running first):

```bash
npm test
```

## Deploy free on Render (about 10 minutes)

Render's free tier hosts this as a Web Service. The game code must be in a
GitHub repository first, because Render deploys from GitHub.

### 1. Put the code on GitHub
1. Create a free account at https://github.com (if you don't have one).
2. Click **New repository**, name it `are-you-a-human`, keep it Public,
   click **Create repository**.
3. On the empty repo page click **uploading an existing file**, then drag in
   everything from this folder **except `node_modules`** (the files:
   `server.js`, `package.json`, `package-lock.json`, `render.yaml`,
   `README.md`, `.gitignore`, and the `public` and `test` folders).
4. Click **Commit changes**.

### 2. Create the Render service
1. Create a free account at https://render.com — choose **Sign up with
   GitHub** so it can see your repository.
2. In the Render dashboard click **New +** → **Web Service**.
3. Select your `are-you-a-human` repository → **Connect**.
4. Fill in:
   - **Name:** `are-you-a-human` (this becomes your link:
     `https://are-you-a-human.onrender.com` — if the name is taken, add
     numbers, e.g. `are-you-a-human-game`)
   - **Language / Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** **Free**
5. Click **Deploy Web Service** and wait a few minutes for the first deploy.
6. Open your link, create a lobby, and send the link + code to friends.
   Anyone can open it in a phone or computer browser — no account needed
   for players.

(Alternative: **New +** → **Blueprint**, pick the repo, and Render reads
`render.yaml` and fills everything in for you.)

### Updating the game later
Upload changed files to the GitHub repo again (or push with git). Render
redeploys automatically.

## Free-tier limitations (good to know)

- **Sleep:** a free Render service sleeps after ~15 minutes with no
  visitors. The first person to open the link after that waits ~30–60
  seconds while it wakes up. After that it's fast. Tip: open the link
  yourself a minute before inviting friends.
- **One server, in-memory lobbies:** all lobbies live in the server's
  memory. If the service restarts (deploy, wake from sleep), open lobbies
  disappear and players must create a new one. Fine for playing with
  friends; not a persistent world.
- **Free hours:** Render free web services include a monthly allowance of
  instance hours (currently 750/month), plenty for casual games.
- No custom domain on the free plan — the link is
  `https://<name>.onrender.com`. A custom domain can be added later on a
  paid plan or by buying a domain and pointing it at Render.

## Project layout

```
server.js          Node http + WebSocket game server (authoritative)
public/index.html  page + styles
public/app.js      game client (canvas, joystick, missions, sounds)
public/shared.js   world geometry shared by server and client
test/simulate.js   simulated 4-player end-to-end test
render.yaml        optional Render Blueprint
```

Only dependency: `ws`. No build step.
