# Run the app locally

Use this doc to start the app on your machine, log in with the fake router, and take screenshots. All commands run in `web/`. The app uses PGlite on disk and the fake router, so it needs no secret and no network service.

## 1. Prepare the demo data

1. Install the packages: `npm ci`.
2. If `web/.env.local` does not exist, copy the example: `cp .env.example .env.local`. Do not read or change an `.env.local` that exists.
3. Stop every dev server of this worktree. PGlite allows one process at a time.
4. Seed the database: `npm run db:seed`. It makes `web/.pglite/` with one demo 堂課 for 班級 56, 課堂 789, with 18 可借格 on 12/9, 12/10 and 12/16.

To start again from empty data, stop the dev server, delete `web/.pglite/` (use its absolute path), and seed again. A second seed without the delete keeps the data and adds only the missing 可借格.

## 2. Start and stop the dev server

Start and stop the server only with `tools/dev-server.ps1` of the Home Repo. It keeps the PID and stops the server by that PID. Pick a free port: other sessions often use 3000.

```powershell
pwsh -File D:/home/tools/dev-server.ps1 start -Name club -Port 3105 -Scratchpad <scratchpad> -WorkDir <worktree>/web -Command "npm run dev -- -p 3105" -TimeoutSec 120
pwsh -File D:/home/tools/dev-server.ps1 stop -Name club -Scratchpad <scratchpad>
```

The first page load compiles for some seconds. `next dev` can add a block to `web/AGENTS.md`; see that file.

## 3. Log in

`ROUTER_GATEWAY=fake` replaces the router with fixed answers from `src/server/router-gateway/fake.ts`.

**Teacher**: open `http://localhost:3105/auth/login`. The fake router page shows the fake teachers. Click one. Use `林老師` (`teacher`): that teacher owns 班級 56, which has the demo 堂課. Then open `/admin`, or the 看板 at `/admin/classes/56/monitor`.

**Student**: a student has no web login. A student Agent calls `/api/v1` with a 課堂金鑰. Use a key from `FAKE_KEYS`:

```bash
curl -H "Authorization: Bearer vcr_sk_fake_student_56a" http://localhost:3105/api/v1/slots
```

`vcr_sk_fake_student_56a` is 07王小明 and `vcr_sk_fake_student_56b` is 08李小華, both in 課堂 789. To see the board as a student does, log in as `林老師`, make a 學生分享連結 in the 課前準備 steps of 班級 56, and open that link in a browser with no login.

## 4. Light and dark mode

The app has no dark theme yet: `globals.css` has no `prefers-color-scheme` rule, so both modes look the same. A ticket can still ask you to check both. Use `--theme both` of the screenshot tool (below). In a normal Chrome, use DevTools → Rendering → "Emulate CSS media feature prefers-color-scheme".

## 5. Take screenshots

`npm run screenshot` shoots a page of the running app with headless Chrome. It uses the installed Chrome (or `--chrome <path>`, or `CHROME_PATH`). It always closes Chrome, also when a step fails. If the close fails, it stops Chrome by its PID. Run `npm run screenshot` with no argument to see all options.

```powershell
npm run screenshot -- --base http://localhost:3105 --as teacher --path /admin/classes/56/monitor --theme both --out <scratchpad>/monitor.png
```

This writes `monitor-light.png` and `monitor-dark.png`. Write the files to your scratchpad, not to the worktree.

- `--as` logs in first as a fake teacher: `teacher`, `otherTeacher`, `noClasses` or `admin`.
- The tool waits until the network is idle. If a part of the page loads later, add `--wait-for <css selector>`.
- Run it from PowerShell. Git Bash changes `--path /admin` into a Windows path. In Git Bash, put `MSYS_NO_PATHCONV=1` before the command.

## 6. Put a screenshot in a PR

Push the image to the `pr-assets` branch of this repo, and link it from the PR body. Do not commit images to the work branch. You do not need to check out `pr-assets`:

```bash
git fetch origin pr-assets
export GIT_INDEX_FILE=<scratchpad>/pr-assets.index   # a separate index: your work branch stays as it is
git read-tree origin/pr-assets
blob=$(git hash-object -w <scratchpad>/monitor-light.png)
git update-index --add --cacheinfo 100644,$blob,<ticket>/monitor-light.png
commit=$(git commit-tree $(git write-tree) -p origin/pr-assets -m "<ticket>: Add PR screenshots")
unset GIT_INDEX_FILE
git push origin $commit:refs/heads/pr-assets
```

Put each ticket's images in a folder with the ticket key. Link an image by its commit, so the link does not change: `https://raw.githubusercontent.com/mz038197/club-booking-board/<commit>/<ticket>/monitor-light.png`. Delete the index file after the push. If the push is refused because another session pushed first, run the steps again.

## 7. Clean up

1. Stop the dev server with `dev-server.ps1 stop`. It checks that the port is free.
2. Delete your screenshots and other temporary files from your scratchpad.
3. Run `git status`. `.env.local` and `.pglite/` are ignored, so the status must be clean.
