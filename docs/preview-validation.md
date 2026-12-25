# Cloudflare Pages preview validation

Do not merge or deploy to production until acceptance tests pass.

## Configuration
- Pages project: solvanta-logistics
- Branch: feature/supplier-management
- Create a separate D1 database: solvanta-logistics-preview-db.
- Apply schema.sql to the preview database only.
- Set the Preview environment D1 binding DB to that database. Leave Production unchanged.
- Configure a separate SESSION_SECRET (at least 32 characters) and review bootstrap authentication configuration before exposing the preview. Never commit secrets.
- Disable or sandbox outbound email integrations in preview.
- Restrict preview access to authorised testers.
- Verify the actual database binding and branch before any write tests.

## Acceptance checks
- Administrator login/logout and session expiry; staff denied supplier routes; anonymous requests denied.
- Supplier and contact create/read/update/delete; duplicate contacts rejected; cascade deletion.
- Search across multiple pages, status filters, invalid pagination and empty results.
- WhatsApp link suppressed for do-not-contact; safe rendering of user input.
- Existing shipment creation, tracking, invoice and staff management flows using synthetic data only.
- Desktop and mobile layouts; browser console and network errors.
- Remove test records; verify production counts unchanged using authorised read-only checks.

Record the preview URL, deployed commit, test outcomes and any failures before requesting production approval.
