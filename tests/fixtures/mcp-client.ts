import { Client, type ClientOptions, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { POST } from "@/app/api/mcp/route";
import { POST as claudePost } from "@/app/api/mcp/claude/route";

export const mcpTestUrl = "https://parrot.example/api/mcp";

// Exercise the real route and SDK framing without starting a web server.
export async function connectMcpClient(token?: string, options?: ClientOptions, endpoint: "direct" | "claude" = "direct") {
  const client = new Client({ name: "parrot-test", version: "1.0.0" }, options);
  const url = endpoint === "claude" ? `${mcpTestUrl}/claude` : mcpTestUrl;
  const post = endpoint === "claude" ? claudePost : POST;
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    fetch: (url, init) => post(new Request(url, init)),
  });
  await client.connect(transport);
  return client;
}
