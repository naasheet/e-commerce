# Marketplace

A multi-vendor marketplace for India: Node.js + Express API, React + Vite client, PostgreSQL, Redis, Socket.io and Razorpay (test mode). See `docs/PROGRESS.md` for what is built.

## Quick start

Needs Node.js 20.19+ and Docker.

```sh
npm install
cp server/.env.example server/.env   # then fill in the two JWT secrets (command inside the file)
npm run stack:up                     # PostgreSQL 16 + Redis 7 in Docker, waits until healthy
npm run migrate
npm run seed                         # test accounts are printed
npm run dev                          # API on :4000, client on :5173
```

Open http://localhost:5173. `GET /api/health` says the API is up; `GET /api/ready` also checks that migrations are applied and Redis answers.

Port 5432 or 6379 already taken? Start the stack with `POSTGRES_PORT=5433 npm run stack:up` (or `REDIS_PORT`), and change the port in `DATABASE_URL` / `REDIS_URL` to match.

`npm run stack:down` stops the containers; the data stays in Docker volumes.

## Commands

| Command | What it does |
|---|---|
| `npm run stack:up` / `stack:down` | Start / stop PostgreSQL and Redis (compose profile `dev`) |
| `npm run dev` | API (watch mode) and Vite together |
| `npm run migrate` | Apply new migrations |
| `npm run seed` | Reset the database to sample data |
| `npm test` | Server tests, against `<database>_test` (needs the stack running) |
| `npm run build` | Build the client |
| `docker compose --profile full up -d --build` | Also run two API containers on ports 4001 and 4002 |
