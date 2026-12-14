# Run the app locally

Use this doc to start the app on your machine, log in with the fake router, and take screenshots. All commands run in `web/`. The app uses PGlite on disk and the fake router, so it needs no secret and no network service.

## 1. Prepare the demo data

1. Install the packages: `npm ci`.
2. If `web/.env.local` does not exist, copy the example: `cp .env.example .env.local`. Do not read or change an `.env.local` that exists.
3. Stop every dev server of this worktree. PGlite allows one process at a time.
4. Seed the database: `npm run db:seed`.

The seed makes `web/.pglite/` with one demo 堂課 for 班級 56, 課堂 789. The 堂課 has 18 可借格 on 12/9, 12/10 and 12/16. A second seed keeps the data and adds only the missing 可借格.

To start again from empty data:

1. Stop the dev server.
2. Delete `web/.pglite/`. Use its absolute path.
3. Seed again: `npm run db:seed`.

## 2. Start and stop the dev server

Start and stop the server only with `tools/dev-server.ps1` of the Home Repo. The script keeps the PID and stops the server by that PID. Other sessions often use port 3000, so pick a free port.

```powershell
pwsh -File D:/home/tools/dev-server.ps1 start -Name club -Port 3105 -Scratchpad <scratchpad> -WorkDir <worktree>/web -Command "npm run dev -- -p 3105" -TimeoutSec 120
pwsh -File D:/home/tools/dev-server.ps1 stop -Name club -Scratchpad <scratchpad>
```

The first page load compiles for some seconds. `next dev` can add a block to `web/AGENTS.md`; see that file.

## 3. Log in

`ROUTER_GATEWAY=fake` replaces the router with fixed answers from `src/server/router-gateway/fake.ts`.

To log in as a teacher:

1. Open `http://localhost:3105/auth/login`. The fake router page shows the fake teachers.
2. Click `林老師` (`teacher`). This teacher owns 班級 56, which has the demo 堂課.
3. Open `/admin`, or open the 看板 at `/admin/classes/56/monitor`.

A student has no web login. A student Agent calls `/api/v1` with a 課堂金鑰. Use a key from `FAKE_KEYS`:

```bash
curl -H "Authorization: Bearer vcr_sk_fake_student_56a" http://localhost:3105/api/v1/slots
```

`vcr_sk_fake_student_56a` is 07王小明, and `vcr_sk_fake_student_56b` is 08李小華. Both keys belong to 課堂 789.

To see the 看板 as a student sees it:

1. Log in as `林老師`.
2. In the 課前準備 steps of 班級 56, make a 學生分享連結.
3. Open that link in a browser with no login.

## 4. Light and dark mode

The app has no dark theme yet: `globals.css` has no `prefers-color-scheme` rule. Thus both modes look the same. A ticket can still ask you to check both modes. Use `--theme both` of the screenshot tool (below). In a normal Chrome, use DevTools → Rendering → "Emulate CSS media feature prefers-color-scheme".

## 5. Take screenshots

`npm run screenshot` shoots a page of the running app with headless Chrome. The tool uses the installed Chrome, or `--chrome <path>`, or `CHROME_PATH`. It always closes Chrome, also when a step fails. If the close fails, it stops Chrome by its PID. Run `npm run screenshot` with no argument to see all options.

CAUTION: Git Bash changes `--path /admin` into a Windows path. Run the tool from PowerShell. In Git Bash, put `MSYS_NO_PATHCONV=1` before the command.

```powershell
npm run screenshot -- --base http://localhost:3105 --as teacher --path /admin/classes/56/monitor --theme both --out <scratchpad>/monitor.png
```

This command writes `monitor-light.png` and `monitor-dark.png`. Write the files to your scratchpad, not to the worktree.

- `--as` logs in first as a fake teacher: `teacher`, `otherTeacher`, `noClasses` or `admin`.
- The tool waits until the network is idle. If a part of the page loads later, add `--wait-for <css selector>`.

## 6. Put a screenshot in a PR

The images go to the `pr-assets` branch of this repo, not to the work branch. You do not need to check out `pr-assets`. A separate index file keeps your work branch as it is.

1. Push the image to `pr-assets`:

   ```bash
   git fetch origin pr-assets
   export GIT_INDEX_FILE=<scratchpad>/pr-assets.index
   git read-tree origin/pr-assets
   blob=$(git hash-object -w <scratchpad>/monitor-light.png)
   git update-index --add --cacheinfo 100644,$blob,<ticket>/monitor-light.png
   commit=$(git commit-tree $(git write-tree) -p origin/pr-assets -m "<ticket>: Add PR screenshots")
   unset GIT_INDEX_FILE
   git push origin $commit:refs/heads/pr-assets
   ```

2. If GitHub refuses the push because another session pushed first, do step 1 again.
3. Delete the index file in your scratchpad.
4. Link the image in the PR body by its commit: `https://raw.githubusercontent.com/mz038197/club-booking-board/<commit>/<ticket>/monitor-light.png`. A commit link does not change.

Put the images of each ticket in a folder with the ticket key.

## 7. Clean up

1. Stop the dev server with `dev-server.ps1 stop`. The script checks that the port is free.
2. Delete your screenshots and other temporary files from your scratchpad.
3. Run `git status`. Git ignores `.env.local` and `.pglite/`, so the status must be clean.
