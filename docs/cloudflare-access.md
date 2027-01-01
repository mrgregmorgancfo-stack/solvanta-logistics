# Cloudflare access bootstrap

Official MCP endpoint: https://mcp.cloudflare.com/mcp (OAuth).
Connect read-only initially. Do not grant account-wide write access as a substitute for preview isolation. Official MCP does not itself enforce the project's preview boundary. A dedicated account or restricted gateway is required before broad write access.

GitHub: create environment cloudflare-preview, restrict deployment branches to feature/supplier-management, store CLOUDFLARE_PREVIEW_API_TOKEN as an environment secret. Start with account D1 Read and Cloudflare Pages Read only. These permissions may include production reads; if that is unacceptable use a separate account or restricted gateway instead. Never paste tokens into chat. Workflow targets fixed preview database ID and filters deployments to preview branch. No arbitrary SQL, deployment, or write operations are exposed.

After credential setup, dispatch workflow on feature/supplier-management. Verify output and only then design narrowly scoped mutation operations. Repository writers can modify workflows; environment branch restrictions alone do not constrain their API use. Production credentials must not be provided to this environment.
