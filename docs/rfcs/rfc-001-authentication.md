# Authentication RFC

Status: Accepted

## Why LinkGuard needs authentication

LinkGuard is a self-hosted broken link checker and site link-graph monitor. Operators expose the web dashboard and API over a network or behind a reverse proxy. Without authentication, any anonymous client on that network can trigger outbound crawls, read crawl results, modify monitored site configurations, and alter notification channel secrets.

Authentication restricts all operational endpoints to a single administrator account. Only the health check, login, refresh, and logout endpoints remain public.

## Main behavior

### Startup bootstrap

When the API starts, it checks PostgreSQL for the configured administrator email. If no account exists, it hashes the configured initial password and creates the administrator record. If the account already exists, startup leaves the stored email and password hash untouched across restarts. Offline OpenAPI generation skips database seeding so schema generation runs without a live database.

### Login, refresh, and logout

Clients sign in by submitting an email and password to the login endpoint. The API normalizes the email, looks up the account, and verifies the password in constant time. Missing accounts run through the same verification timing path as wrong passwords. Invalid credentials return HTTP `401` with an unauthorized error code.

Valid credentials produce a short-lived HS256 JSON Web Token access token with a 15-minute lifetime and an opaque refresh token with a 7-day lifetime. The API stores a hash of the refresh token in PostgreSQL alongside its expiration timestamp. The login response returns HTTP `200` with `{ user, accessToken, refreshToken }` and sets two `HttpOnly` cookies with `SameSite=Lax` and a `Secure` flag controlled by environment configuration.

Clients obtain new tokens through the public `/api/auth/refresh` endpoint. The API reads the refresh token from the request body or `Bearer` header first, falling back to the refresh cookie when absent. When a request authenticates via the refresh cookie, the API verifies the `Origin` and `Referer` headers before rotating tokens. The API hashes the token, verifies it exists in PostgreSQL and is neither expired nor revoked, issues a new access token and refresh token with a sliding 7-day expiration from the time of rotation, and marks the previous refresh token as rotated. If the token is missing, expired, revoked, or already rotated, the API revokes the active token family when applicable, clears both the access and refresh cookies, and returns HTTP `401`.

The logout endpoint is public. If the client sends a refresh token in the cookie or request body, the API revokes it in PostgreSQL. Logout always clears both the access and refresh cookies and returns HTTP `204` with an empty body, even when no valid session exists.

### Request protection and session inspection

All API routes require authentication by default. Only health checks, login, refresh, and logout are public.

Protected routes accept either an authorization `Bearer` access token header or the access token cookie. When both are present, the `Bearer` header takes precedence. The API verifies the access token signature and expiration, then confirms the user record still exists in PostgreSQL. Missing, expired, or tampered tokens and deleted accounts return HTTP `401`.

State-changing requests authenticated with the access token cookie verify `Origin` and `Referer` headers when present. If either header does not match the configured origin or request host, the API rejects the request with HTTP `403`. Requests authenticated with a `Bearer` header skip this origin check.

A protected session inspection endpoint returns the signed-in administrator ID and email.

### Rate limiting

The login endpoint allows 5 requests per 60 seconds per client IP address. A sixth request within 60 seconds returns HTTP `429` with a rate-limited error code. When trusted proxy mode is enabled, the API reads the client IP from forwarded proxy headers. Health checks and authenticated endpoints are not throttled by this rule.

## Technology choices

1. `@nestjs/authentication` for scrypt password hashing and HS256 JSON Web Token signing and verification.
2. `cookie-parser` for reading session cookies on incoming HTTP requests.
3. `@nestjs/throttler` for per-IP login rate limiting.
4. `drizzle-orm` with `pg` for storing and querying user and refresh token records in PostgreSQL.
5. `zod` and `@hey-api/openapi-ts` for validating authentication payloads and generating the OpenAPI specification and TypeScript SDK.

## Decisions

1. **Dual token transport with Bearer precedence.** The web app uses `HttpOnly` cookies for both access and refresh tokens so browser JavaScript never touches raw tokens, while CLI or API clients can use the JSON `accessToken` and `refreshToken` fields. When both exist on a request, the explicit header or body value wins over cookies.
2. **Short-lived access JWT with PostgreSQL refresh rotation.** Keeping access tokens at 15 minutes limits exposure if an access token leaks, while storing hashed refresh tokens in PostgreSQL enables rotation, reuse detection, and server-side revocation on logout.
3. **Idempotent admin bootstrap on startup.** Seeding runs only when the configured administrator email is absent. Changing the initial password environment variable later does not overwrite an existing account.
4. **Idempotent public logout.** Keeping logout public ensures stale or logged-out browser sessions revoke any present refresh token, clear both cookies, and receive HTTP `204` instead of failing with `401`.
5. **Origin and Referer check for cookie mutations.** Checking `Origin` and `Referer` blocks cross-site state changes and unauthorized cookie refreshes without adding a separate CSRF token endpoint.
6. **Single-route login throttling.** Restricting rate limiting to the login endpoint slows password brute-force attempts without blocking health checks or crawl operations.
7. **Offline bootstrap bypass.** Skipping startup seeding during OpenAPI generation lets the build emit the API specification and TypeScript SDK without PostgreSQL running.

## Constraints

1. LinkGuard supports a single administrator account. Multi-user registration, role-based access control, and password reset flows are out of scope.
2. Access tokens are stateless HS256 JSON Web Tokens valid for 15 minutes and signed with a secret of at least 32 characters. Revoking a refresh token on logout stops future refreshes immediately, while an already issued access token stays valid until its 15-minute expiration or user deletion.
3. Refresh tokens require a dedicated PostgreSQL table and database migration before endpoint implementation.
4. Passwords must be at least 8 characters and at most 4 KiB.
5. Any change to authentication endpoints or schemas requires regenerating the OpenAPI specification and TypeScript SDK.

## Planned integration tests

Integration tests run against real PostgreSQL and Redis instances.

1. **User storage.** Persist a user record, verify case-insensitive and whitespace-trimmed email lookup, and verify that duplicate email inserts are ignored cleanly without throwing constraint errors.
2. **Admin bootstrap.** Run startup seeding against an empty database to verify one administrator row is created with a lowercased email and valid password hash, then run seeding again with a different configured password to confirm the existing row stays unchanged.
3. **Refresh token lifecycle.** Store a hashed refresh token in PostgreSQL, rotate it to a new token, verify expired or revoked tokens are rejected, and confirm that reusing a rotated token revokes the active token family.
4. **Authentication API integration.** Boot the API with PostgreSQL and verify the HTTP authentication flows:
   - Anonymous requests fail on protected routes with `401` while health checks return `200`.
   - Bad login credentials return `401`, and valid credentials return `200` with both tokens and both `HttpOnly` cookies.
   - The session inspection endpoint succeeds with either the access cookie or the `Bearer` header, and prefers the `Bearer` header when both are sent.
   - Refreshing issues a new access token and rotates the refresh token, while invalid, expired, or reused refresh tokens return `401` and clear both cookies.
   - Cookie-authenticated mutations and cookie refreshes with a mismatched `Origin` or `Referer` return `403`, while matching origins and `Bearer` requests succeed.
   - Logout revokes the refresh token, returns `204`, and clears both cookies, causing subsequent cookie refreshes and protected requests to fail with `401`.
   - Five login attempts reach the handler and the sixth attempt within 60 seconds returns `429`, while health checks still return `200`.
