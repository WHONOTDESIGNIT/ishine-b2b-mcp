# iShine B2B MCP

[![Listed in Awesome MCP Servers](https://sagargupta.online/awesome-mcp-servers/badge.svg)](https://github.com/Sagargupta16/awesome-mcp-servers)
[![iShine B2B MCP connector](https://glama.ai/mcp/connectors/com.iplmanufacturer/ishine-ipl-manufacturer-mcp/badges/score.svg)](https://glama.ai/mcp/connectors/com.iplmanufacturer/ishine-ipl-manufacturer-mcp)
[![iShine B2B MCP server](https://glama.ai/mcp/servers/WHONOTDESIGNIT/ishine-b2b-mcp/badges/score.svg)](https://glama.ai/mcp/servers/WHONOTDESIGNIT/ishine-b2b-mcp)

Official B2B MCP server for **iShine (Shenzhen iShine Technology Co., Ltd.)** — an OEM/ODM manufacturer of home-use IPL hair-removal devices and LED light-therapy beauty devices.

This repository is the source of the public MCP endpoint used by buyers, purchasing agents and AI agents to look up iShine factory data: product specifications, MOQ and order terms, return policy, certifications, pricing access workflow and custom-project qualification.

**Live endpoint:** `https://mcp.iplmanufacturer.com/mcp` (Streamable HTTP, POST only) — landing page with the full tool list: https://mcp.iplmanufacturer.com/ · mirror: `https://mcp.iplmanufacturer.com/mcp`

**Company site:** https://iplmanufacturer.com · **Contact:** service@ishineco.com

## Why this exists

Most B2B directories are built for humans scrolling a grid of product cards. An AI agent that needs to answer "can this factory do 300 units of an IPL device, what certifications do they hold, and how do I get a quote?" has no way to ask. This MCP server exposes the same facts as structured tool calls, with a built-in rule that public tools never invent factory prices.

## Listed on Glama

[![iShine B2B MCP connector](https://glama.ai/mcp/connectors/com.iplmanufacturer/ishine-ipl-manufacturer-mcp/badges/score.svg)](https://glama.ai/mcp/connectors/com.iplmanufacturer/ishine-ipl-manufacturer-mcp)

This server is listed as a [Glama MCP connector](https://glama.ai/mcp/connectors/com.iplmanufacturer/ishine-ipl-manufacturer-mcp) and as a [Glama MCP server](https://glama.ai/mcp/servers/WHONOTDESIGNIT/ishine-b2b-mcp) entry for this repository. On that page you can browse the tool definitions, check the quality score, and try the endpoint online with the [MCP Inspector](https://glama.ai/mcp/inspector).

## Install in MCP clients

The production endpoint is a remote Streamable HTTP server, so no local build is needed — point any MCP client at the URL.

**Claude Desktop** (`claude_desktop_config.json`) and **Cursor** (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "ishine-b2b": {
      "type": "http",
      "url": "https://mcp.iplmanufacturer.com/mcp"
    }
  }
}
```

**VS Code** (`.vscode/mcp.json`):

```json
{
  "servers": {
    "ishine-b2b": {
      "type": "http",
      "url": "https://mcp.iplmanufacturer.com/mcp"
    }
  }
}
```

Tools come in three tiers. The **10 keyless read-only tools** (catalogue, MOQ, order terms, return policy, certifications, company profile, pricing-access guide, application status, custom-project guide) need no credentials. The **2 keyless submission tools** (`submit_pricing_application`, `submit_agent_feedback`) transmit buyer details - website, contact name, mobile, email - to iShine, so a buyer has to agree before they run. The **2 key-issued tools** (`submit_custom_project_brief`, `submit_mockup_revision`, and factory EXW quotes through `get_factory_pricing`) need an iShine-issued key, passed as `Authorization: Bearer <key>` or `x-api-key` - never inside tool arguments. Published prices are suggested retail; factory EXW quotes need the key.

## Install in Antigravity

Antigravity 2.0 installs this repository as a plugin bundle (`plugin.json`, `skills/`, `mcp_config.json`):

```bash
agy plugin install https://github.com/WHONOTDESIGNIT/ishine-b2b-mcp
```

The bundle ships the `ishine-b2b-sourcing` skill and registers the MCP server in `mcp_config.json`:

```json
{
  "mcpServers": {
    "ishine-b2b": {
      "type": "http",
      "url": "https://mcp.iplmanufacturer.com/mcp"
    }
  }
}
```

The endpoint is remote, so no local build or runtime install is needed.

## Tools

| Tool | What it does |
|---|---|
| `list_products` | List catalogue products with SKU, MOQ and official product URLs |
| `get_product` | Full spec sheet for one model |
| `get_order_terms` | MOQ, lead time, Incoterms and payment terms |
| `get_return_policy` | Warranty and returns policy |
| `get_certifications` | Certifications and compliance scope per model |
| `get_company_profile` | Factory profile: capabilities, location, contact |
| `get_pricing_access_guide` | How a buyer obtains a pricing key |
| `submit_pricing_application` | Tier-2 qualification application (returns an application id + claim token) |
| `check_application_status` | Check a qualification application by claim token |
| `get_factory_pricing` | Factory price tiers — **requires an authorized pricing key** |
| `get_custom_project_guide` | Tier-3 custom project workflow (requires a pricing key) |
| `submit_custom_project_brief` | Forward a custom project brief (requires a pricing key) |
| `submit_mockup_revision` | Forward a 3D mockup revision request (requires a pricing key) |
| `submit_agent_feedback` | Structured feedback back to the factory |

## Accuracy rules (enforced in the server instructions)

- Public tools never return factory unit prices on their own. `get_factory_pricing` requires a valid iShine-issued API key, passed as `Authorization: Bearer <key>` or `x-api-key` — never inside tool arguments.
- Product images are not embedded in responses; agents should fetch each product official URL to view them.
- Standard mass-production MOQ is 500 units per model with high-precision four-colour printing on gift-box sleeves; smaller trial/MVP runs are quoted separately with digital printing.
- FDA 510(k) K222537 covers specific models only — check `get_certifications` for the per-model scope.
- No invented facts, no invented prices, no invented certifications.

## Run it locally

```bash
npm install
npm run dev      # local Streamable HTTP server
npm test         # tool-level test suite
```

Required environment variables are listed in `.env.example`. The server needs no credentials for the public read-only tools.

## Deployment

The production endpoint runs as a Netlify Function (`netlify/functions/mcp.ts`) with a CDN edge rate limit of 90 POST requests per 60 seconds per IP. The MCP payload is served over Streamable HTTP at `/mcp`.

## Registry

This server is published in the official MCP Registry as `com.iplmanufacturer/ishine-ipl-manufacturer-mcp`:

- Entry: https://registry.modelcontextprotocol.io/v0/servers/com.iplmanufacturer%2Fishine-ipl-manufacturer-mcp/versions/latest
- `server.json`: [`server.json`](./server.json)

## Assets

- `assets/ishine-logo-400x400.png` — 400×400 PNG wordmark, used as the server icon in marketplace listings.

## License

MIT — see [LICENSE](./LICENSE).

## Accuracy note

Every figure this server returns traces to the company own published declarations at https://iplmanufacturer.com/supplier.json and https://iplmanufacturer.com/llms.txt. Fields without a public source are left empty rather than estimated.

## Data sent by this plugin

The ten read-only tools return public catalogue data and send nothing about the user. Two tools are different: `submit_pricing_application` sends the buyer's company website, contact name, mobile phone and business email to iShine for human review, and `submit_agent_feedback` sends the feedback text the buyer writes. Both are only meant to be called after the buyer agrees. Two further tools, `submit_custom_project_brief` and `submit_mockup_revision`, need a key issued by iShine and send the project details the buyer enters. The plugin itself stores nothing; every request goes to `mcp.iplmanufacturer.com`.
