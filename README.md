# ArtCrew Backend

Photography marketplace API — Express + PostgreSQL. REST under `/api/v1`.

## Setup

```bash
npm install
cp .env.example .env        # fill DB_* and JWT_SECRET / OTP_SECRET
npm run migrate             # applies db/migrations/*.sql
npm run seed                # creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD
npm run dev
```

## API docs (Swagger)

- **Swagger UI:** http://localhost:5000/api-docs
- **OpenAPI JSON:** http://localhost:5000/api-docs.json (Postman → Import → Link)

Trying the API in Swagger:
1. `POST /auth/otp/send` with `{ "phone": "9876543210" }`. In dev the code is returned as `dev_otp`.
2. `POST /auth/otp/verify` with `{ "phone": "9876543210", "otp": "<dev_otp>", "app": "customer" }`.
3. Copy `data.tokens.access_token` → **Authorize** → paste. The token stays saved across reloads.
   For admin endpoints use `POST /auth/admin/login` with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

Swagger env vars:

| Var | Use |
|---|---|
| `API_BASE_URL` | Server URL Swagger calls (e.g. `https://api.artcrew.in`) |
| `API_PROD_URL` | Optional second server in the dropdown |
| `SWAGGER_ENABLED` | `true`/`false`; defaults to off when `NODE_ENV=production` |

**Documenting a new endpoint:** put an `@swagger` JSDoc block right above the route in
`src/routes/<module>.routes.js` (copy one from `auth.routes.js`). Write paths without `/api/v1`.
Reuse the shared schemas, responses and params from `src/config/swagger.js` (`#/components/schemas/User`,
`#/components/responses/Unauthorized`, `#/components/parameters/IdParam`, ...) and add new shared schemas there.
nodemon restarts on save, then refresh the page.

## Structure

```
db/migrations/      numbered SQL migrations (tracked in schema_migrations)
src/config/         env, db pool, migrate, seed, swagger (shared schemas)
src/routes/         route → validation → controller wiring + @swagger docs per endpoint
src/validations/    express-validator chains
src/controllers/    request handlers
src/services/       business logic (auth.service: OTP, sessions, social login)
src/models/         SQL queries per table
src/middleware/     auth, validate, rate limit, errors
src/utils/          response helpers, tokens, audit log, notifier
```

## Modules done

- **2.1 Auth & User** — OTP login/signup (phone or email), Google/Apple, admin password login,
  rotating refresh tokens, logout (one / all devices), profile, addresses, preferences, FCM devices,
  account deletion, admin user CRUD.

New modules: add a migration file `db/migrations/00N_<module>.sql`, then model → controller → validation → route, and register the route in `src/routes/index.js`.
