# MCP server

The site's content as an [MCP](https://modelcontextprotocol.io) server at `https://murugappan.dev/mcp`. The tool list is `MCP_TOOLS` in `packages/contracts/mcp.ts`, with handlers in `mcp.tools.ts`. Tools and resources call the same services as the REST API through `runInRequest`.
