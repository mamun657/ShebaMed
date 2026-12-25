import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import type { Document } from "mongodb";
import type { GroqFunctionTool } from "../processing";
import { AppError } from "../security";
import { createMedicalMcpServer, mcpToolSchemas } from "./medical-tools";

const groqMedicalToolNames = [
  "search_medical_records",
  "get_latest_lab_results",
  "get_medication_history",
  "get_prescription_details",
  "search_patient_knowledge_graph",
] as const;
const structuredResultSchema = z.record(z.string(), z.unknown());
const toolSchemaShape = z.object({
  type: z.literal("object"),
  properties: z.record(z.string(), z.unknown()).optional(),
  required: z.array(z.string()).optional(),
}).passthrough();
const maxToolResultCharacters = 4000;

function boundedToolData(value: unknown): unknown {
  if (typeof value === "string") return value.slice(0, 800);
  if (Array.isArray(value)) return value.slice(0, 8).map(boundedToolData);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .slice(0, 20)
      .map(([key, child]) => [key, boundedToolData(child)]),
  );
}

export async function createGroqMedicalToolAdapter(
  user: Document,
  patientId: string,
) {
  const server = createMedicalMcpServer({ user, fixedPatientId: patientId });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client(
    { name: "shebamed-groq-adapter", version: "1.0.0" },
    { capabilities: {} },
  );
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const discovery = await client.listTools({}, { timeout: 3000 });
    const available = new Map(discovery.tools.map((tool) => [tool.name, tool]));
    const tools: GroqFunctionTool[] = [];
    for (const name of groqMedicalToolNames) {
      const discovered = available.get(name);
      if (!discovered) throw new AppError(503, `Required MCP tool is unavailable: ${name}`);
      const parsedSchema = toolSchemaShape.safeParse(discovered.inputSchema);
      if (!parsedSchema.success)
        throw new AppError(502, `MCP tool schema is invalid: ${name}`);
      const properties = { ...(parsedSchema.data.properties ?? {}) };
      delete properties.patientId;
      const required = (parsedSchema.data.required ?? []).filter(
        (property) => property !== "patientId",
      );
      tools.push({
        type: "function",
        function: {
          name,
          description: String(discovered.description ?? "").slice(0, 500),
          parameters: {
            ...parsedSchema.data,
            properties,
            required,
          },
        },
      });
    }

    return {
      tools,
      async callTool(name: string, rawArguments: unknown) {
        if (!groqMedicalToolNames.includes(name as (typeof groqMedicalToolNames)[number]))
          throw new AppError(403, "The requested MCP tool is not allowed");
        const args =
          typeof rawArguments === "string"
            ? JSON.parse(rawArguments)
            : rawArguments;
        if (!args || typeof args !== "object" || Array.isArray(args))
          throw new AppError(400, "Invalid MCP tool arguments");
        const schema = mcpToolSchemas[name as keyof typeof mcpToolSchemas];
        const validated = schema.safeParse({
          ...(args as Record<string, unknown>),
          patientId,
        });
        if (!validated.success)
          throw new AppError(400, "MCP tool arguments did not match its schema");
        const result = await client.callTool(
          { name, arguments: validated.data as Record<string, unknown> },
          undefined,
          { timeout: 3000 },
        );
        if (result.isError)
          throw new AppError(502, `MCP tool failed: ${name}`);
        const structured = structuredResultSchema.safeParse(result.structuredContent);
        if (!structured.success)
          throw new AppError(502, `MCP tool returned invalid data: ${name}`);
        const bounded = boundedToolData(structured.data);
        const serialized = JSON.stringify(bounded);
        if (serialized.length > maxToolResultCharacters)
          return { truncated: true, message: "Tool output exceeded the context limit." };
        return bounded;
      },
      async close() {
        await client.close();
        await server.close();
      },
    };
  } catch (error) {
    await client.close();
    await server.close();
    throw error;
  }
}
