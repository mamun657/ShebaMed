import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { currentUser } from "@/lib/auth";
import { AppError, checkOrigin, rateLimit } from "@/lib/security";
import { createMedicalMcpServer } from "@/lib/mcp/medical-tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let server: ReturnType<typeof createMedicalMcpServer> | undefined;
  try {
    if (Number(request.headers.get("content-length") || 0) > 1_000_000)
      throw new AppError(413, "Request body too large");
    if (request.headers.has("origin")) checkOrigin(request);
    const user = await currentUser();
    await rateLimit(`mcp:${String(user._id)}`, 120);
    server = createMedicalMcpServer({ user });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: 1_000_000,
    });
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    await server.close();
    return response;
  } catch (error) {
    if (server) await server.close();
    if (error instanceof AppError)
      return Response.json({ error: error.message }, { status: error.status });
    console.error("[mcp] request failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return Response.json({ error: "MCP request failed" }, { status: 500 });
  }
}
