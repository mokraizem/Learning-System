# EduSphere LMS

Enterprise multi-tenant SaaS Learning Management System.
Stack: NestJS + TypeScript, PostgreSQL, Redis, BullMQ, React, Vite, Tailwind.
(The original Laravel plan was replaced; see [docs/STACK_DECISIONS.md](docs/STACK_DECISIONS.md).)

## Milestone status

| # | Milestone | Status |
|---|-----------|--------|
| 1 | Foundation | **Done.** Backend and frontend run together and are tested. The Docker Compose file is syntax-checked but has not been run. |
| 2 | Authentication and multi-tenancy | Not started |
| 3-9 | Courses, learning, exams, certificates, billing, analytics, production readiness | Not started |

## Prerequisites

- Node.js 22+
- PostgreSQL 16+ and Redis 7+ (or Docker and Docker Compose)

## Run with Docker

```bash
cp .env.example .env      # then set DB_PASSWORD
docker compose up --build
```

App at http://localhost:8080 (Nginx sends `/api` to the backend and the rest to Vite).
API docs at http://localhost:8080/api/docs.

## Run without Docker

```bash
# backend (needs PostgreSQL and Redis running)
cd backend
cp .env.example .env          # edit DATABASE_URL
npm ci
npm run dev                   # http://localhost:3000/api/v1/health

# frontend (second terminal)
cd frontend
npm ci
npm run dev                   # http://localhost:5173, proxies /api to localhost:8080 by default
```

Set `VITE_PROXY_TARGET=http://127.0.0.1:3000` when starting the frontend to point it directly at the backend.

## Tests and checks

```bash
cd backend
# tests use a separate database, edusphere_test, on the local PostgreSQL
TEST_DB_PASSWORD=<password of the edusphere role> npm test
npm run lint && npm run typecheck && npm run build

cd ../frontend
npm test && npm run lint && npm run typecheck && npm run build
```

## Demo accounts

Added with the Milestone 2 seeders (local/development only). They will be listed here.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Stack decisions and replacements](docs/STACK_DECISIONS.md)
