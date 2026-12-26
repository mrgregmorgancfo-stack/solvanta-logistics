# Production release gates

- Preview-only changes; no production merge or migration authorized.
- Verify dispatch reconciliation and suppression migration coverage; test concurrent callbacks and consent revocation.
- Approve retention schedule, legal holds, backup handling and deletion procedure before enabling any redaction.
- Approve privacy and deletion pages before public deployment or Meta publication.
- Verify Preview access controls, signed webhook isolation, real inbound receipt, and explicitly approved single outbound test.
- Review production credentials, database backup and restore, migration rollback, access logging, and incident response.
- MCP supplier tools must use authenticated, role-scoped access and explicit approval for outbound operations. No arbitrary SQL.
- Cloudflare account-wide credentials are not a Preview-only security boundary; enforce isolation before granting autonomous production access.
