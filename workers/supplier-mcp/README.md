# Preview MCP Worker

The dedicated Worker and custom domain are provisioned. Managed OAuth is configured on the exact hostname with a single administrator allow policy. The deployed scaffold remains disabled. The source validates Access JWT signatures, issuer, audience, expiry and active D1 administrator status before dispatching read-only tools.

The only D1 binding is the fixed preview database. D1 bindings are not inherently read-only. No production credentials or outbound messaging are permitted. Keep SUPPLIER_MCP_ENABLED=false until regression, live OAuth discovery, negative authentication and interactive login tests are complete. Production requires separate final release confirmation.

The earlier Access SaaS OIDC app is unused by Managed OAuth; retain its secret until migration cleanup is reviewed. Never commit secrets.
