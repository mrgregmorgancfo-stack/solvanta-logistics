# Preview MCP Worker scaffold

Not deployed. The entry point returns 404 for every request. Public URLs are disabled and the only D1 binding targets the fixed preview database. D1 bindings themselves are not read-only; the application must enforce read-only operations.

Before deployment: select an OAuth issuer compatible with the intended client, implement and test token verification and scope mapping, configure an explicit preview hostname, and verify isolation. Do not copy production credentials or enable outbound WhatsApp. Do not run wrangler deploy from this scaffold until the release gates are satisfied.
