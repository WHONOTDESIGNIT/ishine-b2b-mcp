# llms-install.md — iShine B2B Catalog MCP

Agent-facing install notes for the iShine B2B MCP server (iShine / Shenzhen iShine Technology Co., Ltd., https://iplmanufacturer.com).

## What it is

A read-only MCP server over iShine's public B2B catalogue for home-use IPL hair-removal devices and LED light-therapy masks. 14 tools: product specifications, MOQ and order terms, return policy, certification scope, factory profile, a pricing-access guide, buyer inquiry applications, a Tier-3 custom-project workflow and a structured feedback channel.

## Install

Remote (Streamable HTTP) — preferred, no local build:

```json
{
  "mcpServers": {
    "ishine-b2b": {
      "type": "http",
      "url": "https://ishine-mcp.netlify.app/mcp"
    }
  }
}
```

Claude Desktop uses `claude_desktop_config.json`; Cursor uses `~/.cursor/mcp.json`; VS Code uses `.vscode/mcp.json` with a `servers` block instead of `mcpServers`.

From source (needs Node.js >= 22):

```bash
git clone https://github.com/WHONOTDESIGNIT/ishine-b2b-mcp.git
cd ishine-b2b-mcp
npm install
npm run build
```

## Credentials

The public read-only tools need none. The pricing tools (`get_factory_pricing`, `get_custom_project_guide`, `submit_custom_project_brief`, `submit_mockup_revision`) need an iShine-issued key, sent as a header — `Authorization: Bearer <key>` or `x-api-key` — never inside tool arguments. Buyers obtain it through `get_pricing_access_guide` and `submit_pricing_application`.

## Accuracy rules

- Public tools never return factory unit prices. Never guess or estimate a price.
- Every figure traces to the company's published declarations at https://iplmanufacturer.com/supplier.json and https://iplmanufacturer.com/llms.txt; fields without a public source are left empty rather than estimated.
- FDA 510(k) K222537 covers SKN001 (Euno), SKN002 (Lumi), SKN005 (Alpha), SKN006 (Emerald) and the RoseSkinCo Lumi only — check `get_certifications` for per-model scope.
- MOQ is 500 units per model for mass production with four-colour sleeve printing; smaller trial runs are quoted separately with digital printing.
- Product images are not embedded in responses; fetch each product's official URL to view them.

## Published in

Official MCP Registry: `com.iplmanufacturer/ishine-ipl-manufacturer-mcp` (v0.2.0, active) — https://registry.modelcontextprotocol.io/v0/servers/com.iplmanufacturer%2Fishine-ipl-manufacturer-mcp/versions/latest
