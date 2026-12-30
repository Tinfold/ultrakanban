# Running the board

## Running with Docker

```sh
cp .env.example .env          # optional: set GITHUB_TOKEN (gh auth token), or add one on the Setup page
docker compose up -d --build  # http://localhost:4317
```

nginx serves the app on `ULTRAKANBAN_PORT` (4317 by default) and both containers restart automatically,
including after a reboot. The database and attachments live in the `ultrakanban-data` volume.

```sh
docker compose logs -f app                            # logs
docker compose cp app:/app/data ./backup             # back up the database and attachments
docker compose down && docker compose up -d --build  # update after pulling changes (or the update button, below)

# Move an existing local board into the container
docker compose stop app
docker compose cp ./data/ultrakanban.db app:/app/data/
docker compose cp ./data/attachments app:/app/data/
docker compose start app
```

The update button in the header moves this checkout to origin's default branch and rebuilds the board for you once
something acts on it: the agent services on Linux, or elsewhere the updater container,
`docker compose --profile updater up -d --build` (it gets the Docker socket; see
[Agents](agents.md#running-agents-unattended)). Changes to `deploy/nginx.conf` take effect after
`docker compose up -d --build` too, since it is built into the nginx image.

On Linux, the updater container also holds the agents container (`--profile agents`) to the limits in **Settings >
Resources** (see [Hardware guardrails](agents.md#hardware-guardrails)): it compares them every 5 seconds and changes the container's with `docker update`, without restarting it,
also after `docker compose up -d` made a new one. Without the updater, the agents container keeps the limits in
`docker-compose.yml`, which are low so that they are safe on any machine: 4 GB of memory, one core and 4096 processes. Set
your own in `.env` with `AGENTS_MEMORY` (such as `8g`), `AGENTS_CPUS` (at most the machine's) and `AGENTS_PIDS`; `0` is no
limit. On Docker Desktop (macOS, Windows) the limits in Settings > Resources are currently not supported: Docker Desktop's
own settings limit its virtual machine. `scripts/setup.sh` puts `0` for all three in `.env` there, and so does an update
from the app; if you start the agents by hand on Docker Desktop, set them to `0` yourself.

There is no authentication, so only publish it on a network you trust. Anyone who can reach it can do what the board
can, and that includes pointing a board's local repository path at any git repository the server can see, then reading
its diffs and merging its branches. In Docker that is any repository in the home directory it mounts
(`ULTRAKANBAN_HOME`): the image trusts every repository whoever owns it (`safe.directory`), so that local repositories
work. To put it on the internet, terminate TLS in front of nginx (or add a `listen 443 ssl` server block with your
certificates in `deploy/nginx.conf`).

## Without Docker

For development, or to run it without Docker. Requires Node.js 22.13+.

```sh
npm install
npm run dev          # http://localhost:5173 (API on :4317)
```

Production:

```sh
npm run build
npm start            # http://127.0.0.1:4317 serves the app and the API
```

| Variable                  | Default               | Purpose                                                                                                                                                                     |
| ------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                    | `4317`                | API / app port                                                                                                                                                              |
| `HOST`                    | `127.0.0.1`           | Bind address. Use `0.0.0.0` to reach it from your phone on LAN                                                                                                              |
| `ULTRAKANBAN_DB`          | `data/ultrakanban.db` | SQLite database file (`:memory:` for throwaway)                                                                                                                             |
| `ULTRAKANBAN_ATTACHMENTS` | next to the database  | Directory for uploaded attachment files                                                                                                                                     |
| `GITHUB_TOKEN`            | `gh auth token`       | Token for checking pull requests (private repos need `repo` read access) and creating repositories (`repo` scope). One set on the Setup page takes precedence               |
| `GITHUB_SYNC_INTERVAL`    | `60`                  | Seconds between pull request checks                                                                                                                                         |
| `ULTRAKANBAN_URL`         |                       | Address people open the app at, e.g. `http://kanban.lan:4317`; notifications link to the ticket there                                                                       |
| `ULTRAKANBAN_HOME`        | home directory        | What `~/` in a board's local repository path stands for. In Docker, your home directory, which the container mounts at the same path (`scripts/setup.sh` puts it in `.env`) |

There is no authentication: only expose it on networks you trust.

## Development

```sh
npm test             # API integration tests (node:test)
npm run test:coverage # the same, with coverage; fails below 95% lines, 90% branches and functions
npm run typecheck
npm run lint
npm run format
```

```
shared/          domain types and zod request schemas used by both sides
server/
  db.ts          SQLite connection, migrations, transactions (publishes change events after commit)
  store/         data access and domain operations (no HTTP)
  routes/        Hono routes: validate input, run store operations in a transaction
src/
  lib/           API client, pure view logic (filter/sort), optimistic cache updates
  hooks/         React Query hooks, board actions, live updates, persisted state
  components/
    board/       canvas, columns, cards, drag and drop, toolbar
    ticket/      ticket dialog, rich text editor, pickers, activity
    boards/      board switcher, settings, tags, import/export, agent API
    ui/          shadcn/ui primitives
```
