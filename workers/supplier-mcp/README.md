# Preview MCP Worker

The dedicated Worker and custom domain are provisioned. Managed OAuth is configured on the exact hostname with a single administrator allow policy. The repository defaults to disabled. The preview can be enabled independently. The source validates Access JWT signatures, issuer, audience, expiry and active D1 administrator status before dispatching read-only tools.

The only D1 binding is the fixed preview database. D1 bindings are not inherently read-only. No production credentials or outbound messaging are permitted. Keep SUPPLIER_MCP_ENABLED=false until regression, live OAuth discovery, negative authentication and interactive login tests are complete. Production requires separate final release confirmation.

The earlier Access SaaS OIDC app is unused by Managed OAuth; retain its secret until migration cleanup is reviewed. Never commit secrets.

## Managed OAuth diagnostics
Managed OAuth consumes the opaque Bearer token at Access and forwards a signed
`Cf-Access-Jwt-Assertion` to the Worker. Do not substitute the bearer token for
the assertion. Cloudflare serves the exact-path resource metadata at
`/.well-known/oauth-protected-resource/mcp`. The Worker advertises that same
resource on an origin-level 401 and validates the fixed Access app audience
(string or array), issuer, signature, times and active administrator record.

The Worker logs one fixed `supplier_mcp_access` reason and two header-presence
booleans per verification. No token, claim value, email, subject, key ID, request
body, or exception text is emitted. Enable custom Worker logs only, with
invocation logs disabled. A 401 issued by Access before forwarding will not
produce an origin diagnostic. Review Access audit logs separately.

The preview phone-number ID is configured outside Git and only scopes the two read-only
WhatsApp metadata tools. No WhatsApp access token or outbound permission is
bound to this Worker. Keep the checked-in feature flag false; the existing
dedicated preview deployment may be enabled for authorized integration tests.
For deployment, inherit existing secret bindings strictly and verify the fixed
preview-only D1 binding before switching traffic.

## Preview deployment checks

Use Node 22.13+ and run `node --test tests/supplier-access-auth.test.mjs`.
Set MCP_ACCESS_ISSUER to the exact HTTPS Access team origin without a trailing slash,
MCP_ACCESS_AUDIENCE to the application audience, and MCP_ADMIN_EMAIL to the
lowercase administrator email. Store these as Worker secrets. Provision
WHATSAPP_PHONE_NUMBER_ID separately. Keep fetch_redirect_error enabled so
key retrieval rejects redirects. Never log these values or add them to Git.
Only inherit reviewed bindings. Check the Worker has no outbound messaging
token. Verify the preview database ID and Access policy before activating a version.

History requires the same channel and E.164 number. An explicit link must
match the requested contact. With no link, only a unique number may match.
Never infer consent from a conversation. Test history separation and confirm
sendAuthorized is false. Roll back to the last verified preview version if
OAuth or contact isolation fails. Production needs separate approval.
