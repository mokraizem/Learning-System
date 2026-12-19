# Architecture

EduSphere LMS is a **modular monolith**: one backend application (`backend/`) split into
business modules under `backend/src/modules/`, plus a React SPA (`frontend/`).
See [STACK_DECISIONS.md](STACK_DECISIONS.md) for the technology choices.

## Backend layout

```
backend/src/
  config/      environment validation (Zod, fails fast)
  database/    PostgreSQL pool + Drizzle, schema/ (tables added per module)
  redis/       shared Redis connection
  queue/       BullMQ queues (default, notifications, pdf, reports)
  modules/     health (implemented) + identity, institutions, courses, enrollments,
               learning, assessments, assignments, certificates, billing,
               notifications, analytics, audit (planned)
```

## Multi-tenancy (Milestone 2)

Shared database and schema (PostgreSQL). Isolation is enforced by institution resolution,
membership checks, policy guards, tenant-aware queries and database constraints, and verified
by cross-tenant security tests.

## Authentication (Milestone 2)

First-party SPA with httpOnly cookie sessions stored in Redis and CSRF protection.
No tokens in `localStorage`.

## API

Versioned REST under `/api/v1`. OpenAPI docs at `/api/docs` outside production.
