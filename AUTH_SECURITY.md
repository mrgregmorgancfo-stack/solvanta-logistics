# Authentication hardening — staged rollout

## What changed
- Replaced the old custom HMAC token with a random, opaque 256-bit session token, carried in an HttpOnly, Secure, SameSite=Strict cookie. D1 stores only a token hash. Idle and absolute expiration are enforced by the server (staff: 15 minutes idle, admin: 10 minutes idle, both: eight hours absolute).
- The session's role/purpose must match the active database staff record. Session revocation occurs on logout and on staff password, role or active-status changes. Legacy signed cookies are intentionally rejected; sign in again.
- Admins must pass TOTP or a single-use recovery code before accessing protected operations. First-time enrollment is a separate ten-minute restricted cookie. Authenticator secrets use AES-GCM encryption and recovery codes are stored as hashes. Normal staff login is unchanged except for the secure session implementation.
- Versioned scrypt new hashes (N=16384,r=8,p=5); legacy salted PBKDF2(100000) hashes are verified and upgraded at successful login. Cloudflare WebCrypto PBKDF2 limits motivated this choice. Native Node-compatible crypto and CPU benchmarking are required.
- Atomic D1 rate counters for logins and MFA enrollment/verification; auth events record outcomes and hashed identifiers without storing secrets or raw tokens.
- Restored SQL baseline inferred from the current shipment and staff queries in the existing API.

## Pre-deployment checklist
1. Review PR, backup the D1 database and bind a separate staging database. Run `node --test test/*.test.mjs` with Node 24. Do not use a production D1 database in preview.
2. For a new test database use `schema.sql`. For existing databases, compare current tables to the schema and apply the additive `migrations/0001_auth_security.sql` after confirming foreign-key and column compatibility. Do not overwrite existing shipment/staff data.
3. In Cloudflare Pages enable the `nodejs_compat` compatibility flag and a recent compatibility date. Set `DB` to the correct staging D1 binding. Native scrypt needs a benchmark on the target Workers plan; local tests are not a Cloudflare runtime certification.
4. Set `ADMIN_2FA_ENCRYPTION_KEY` as a private base64-encoded random 32-byte value. Maintain a restricted key backup for authenticator recovery; never commit the value. Keep the existing `ZEPTOMAIL_API_KEY` only in server secrets. The legacy `SESSION_SECRET` is no longer used by the updated code.
5. For a fresh database only, set `ALLOW_ADMIN_BOOTSTRAP=true` with unique bootstrap credentials (at least 16 characters), sign in to enroll the first authenticator, and then remove the flag and bootstrap secrets. Existing unenrolled admins must enroll after password verification. Ensure this rollout is controlled and administrators store recovery codes privately.
6. Verify staff login and shipment UI on preview; test admin enrollment, logout, role change, and password reset revocation. Confirm public tracking continues to return only public shipment fields. Expect existing sessions to be signed out. Rolling directly back to the old code after a password has been upgraded to scrypt would lock that user out; use a compatibility rollback build that understands both formats.
7. Review static Pages deployment exclusions for development artifacts such as test and migration files; no secret values belong in this public repository.

## Testing and monitoring
`node --test test/*.test.mjs` exercises the real auth/router code using a local in-memory SQLite D1 adapter. No live email, secrets or network resources are required. CI runs on pull requests.
Use restricted access to inspect `auth_events` for denied or rate-limited authentication events, and schedule deletion of expired rate counters and retention-bound events. Alert routing and scheduled cleanup are left for staging/production operator configuration. Enable edge-level rate limiting in addition to database throttles.
