# Architecture

EduSphere LMS is a **modular monolith**: one Laravel application (`backend/`) split into
business modules under `backend/app/Modules/`, plus a React SPA (`frontend/`).

## Modules (planned)

Identity, Institutions, Courses, Enrollments, Learning, Assessments, Assignments,
Certificates, Billing, Notifications, Analytics, Audit.

## Multi-tenancy

Shared database and schema (PostgreSQL). Tenant isolation is enforced by institution
resolution middleware, membership checks, policies, tenant-aware queries and database
constraints, and verified by cross-tenant security tests (Milestone 2).

## Authentication

Laravel Sanctum first-party SPA (cookie session + CSRF). No tokens in `localStorage`.

## Status

See the milestone table in the root README.
