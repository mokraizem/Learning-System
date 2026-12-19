# EduSphere LMS

Enterprise multi-tenant SaaS Learning Management System (Laravel + React + PostgreSQL + Redis).

## Milestone status

| # | Milestone | Status |
|---|-----------|--------|
| 1 | Foundation | **In progress.** Frontend, Docker/Nginx config and docs are done. The Laravel backend is not scaffolded yet. |
| 2 | Authentication and multi-tenancy | Not started |
| 3-9 | Courses, learning, exams, certificates, billing, analytics, production readiness | Not started |

## Prerequisites

- Docker and Docker Compose
- (Without Docker) PHP 8.4+, Composer 2, Node 22+, PostgreSQL 17, Redis 7

## Quick start (Docker)

```bash
cp .env.example .env      # then set DB_PASSWORD
docker compose up --build
```

App: http://localhost:8080 (Nginx proxies `/api` to Laravel and everything else to Vite).

> The backend service needs the Laravel app in `backend/` (not added yet). Until then only the
> frontend can be run on its own.

## Frontend

```bash
cd frontend
npm ci
npm run dev        # http://localhost:5173
npm run typecheck
npm run lint
npm test
npm run build
```

## Demo accounts

Added with the Milestone 2 seeders (local/development only). They will be listed here.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
