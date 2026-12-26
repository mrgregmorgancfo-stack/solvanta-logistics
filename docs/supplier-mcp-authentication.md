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
