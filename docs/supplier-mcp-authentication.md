# Supplier MCP authentication boundary

The internal POST /api/supplier-mcp route uses the existing verified staff session, then requires an administrator principal, the exact preview hostname and SUPPLIER_MCP_ENABLED=true. Leave the flag unset until internal access testing is authorized. This route is not a remote OAuth MCP service.

## Remote transport release requirements

- Separate preview-only Worker with a fixed preview D1 binding; no general Cloudflare API token.
- OAuth protected resource metadata and a supported authorization server with client registration compatible with the intended MCP client.
- Validate issuer, audience, signature, expiration, scopes and administrator mapping on every request. Never accept role or actor identity from request JSON.
- Read-only scope initially; separate authorization and audit for future mutations.
- Origin validation, request limits, no-store responses, revocation and rate limiting.
- Verify protocol negotiation, discovery, tool calls and authorization failures using the intended client before enabling access.
- Do not expose credentials, message bodies, arbitrary SQL or outbound messaging in the initial release.

No production deployment, flag activation or OAuth provider selection is implied by this design.


## Administrative review and contact protection requirements

The current remote MCP service remains read-only. A future administrative review feature must preserve the preview-only database boundary and fail closed when a record's authorization or qualification is not established.

- Keep historical outreach, unqualified records, delivery failures and security-flagged correspondence outside the approved supplier register. Mailbox presence or a successful reply is not evidence of purchasing authorization or consent.
- Honor existing suppression and opt-out decisions. Any future protective mutation must be individually authorized, must not remove a suppression or enable outbound messaging, and must retain an audit record without storing credentials or message bodies.
- Treat qualification and possible duplicate records as review findings only. Do not automatically merge, delete, import or promote contact records; require an independent documented review before changing approved supplier data.
- Preserve existing administrator-only OAuth validation, minimize scopes, and reject client-supplied actor or role claims. The administrative review feature may not expose generic SQL, bulk contact export/import or outbound communication tools.
- Before any implementation is approved, validate non-administrator denial, preview/production separation, suppression preservation, audit redaction, replay safety and unchanged outbound-message restrictions. Runtime mutation tools and expanded OAuth grants remain disabled until independently reviewed.

This section records proposed safeguards only. It does not enable a write tool, grant a permission, change any database record, or authorize deployment.
