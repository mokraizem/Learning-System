# Stack decisions and replacements

The original brief specified a PHP/Laravel backend. The build environment used for development
cannot reach Packagist (Composer's package registry), so Laravel packages cannot be installed
there. The backend was therefore implemented on Node.js + TypeScript, keeping the same
architecture (modular monolith, REST `/api/v1`, PostgreSQL, Redis, queues, policy-based
authorization, Sanctum-style cookie auth).

| Original | Replacement | Notes |
|----------|-------------|-------|
| PHP 8.4 | Node.js 22 + TypeScript | |
| Laravel 13 | NestJS 12 on Fastify | Modules, DI, guards and pipes map closely to Laravel concepts |
| Eloquent + migrations | Drizzle ORM + drizzle-kit | SQL-first, no binary engine |
| Form Requests | Zod schemas (validation pipes) | Same Zod library as the frontend |
| Policies and Gates | NestJS Guards + policy classes | Planned for Milestone 2 |
| Laravel Sanctum (SPA) | Redis-backed httpOnly cookie sessions + CSRF | Planned for Milestone 2; no tokens in localStorage |
| Spatie Laravel Permission | Roles/permissions tables with the same schema names | Planned for Milestone 2 |
| Laravel Queues | None yet | BullMQ was set up but never used, so it was removed. Add it back with the first background job |
| Laravel Horizon | None | Only useful with queues |
| Pest / PHPUnit | Vitest | Tests run against real PostgreSQL and Redis |
| Laravel Pint | Prettier + ESLint | |
| OpenAPI (Scribe/L5-Swagger) | @nestjs/swagger | Served at `/api/docs` in non-production |
| Nginx, PostgreSQL, Redis, Docker | Unchanged | |

Frontend stack is unchanged from the brief (React, TypeScript, Vite, React Router, TanStack Query,
Axios, React Hook Form, Zod, Tailwind CSS, Recharts), with these notes:
- TypeScript is pinned to 6.0.x because `typescript-eslint` does not support 7.x yet.
- Linting uses ESLint as specified.
