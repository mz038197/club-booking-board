# AGENTS.md

## Run and test

- **Run, log in, or screenshot** the app locally (fake router, demo data, light and dark mode, PR images): see `docs/agents/run-locally.md`.
- **Test** in `web/` before every push: `npm test`, `npm run typecheck`, `npm run lint`. CI (`.github/workflows/ci.yml`) runs the same three on each PR and each push to `main`. It also runs the real-Postgres tests, which skip locally without `TEST_DATABASE_URL`.

## Agent skills

### Issue tracker

Issues and specs live in Jira, in the default project of your `jira init`, used through the `jira` CLI, with the label `club-booking-board`. Code and pull requests stay on GitHub. Older issues stay in GitHub Issues. When you start or finish a ticket, move its status as in **Ticket lifecycle**. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical labels, each string equal to its role name. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.
