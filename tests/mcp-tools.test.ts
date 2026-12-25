import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createGroqMedicalToolAdapter } from "../lib/mcp/groq-adapter";
import {
  createMedicalMcpServer,
  mcpToolSchemas,
} from "../lib/mcp/medical-tools";

describe("medical MCP tools", () => {
  it("does not accept caller-supplied patient IDs for self-service tools", () => {
    const patientId = new ObjectId().toHexString();
    expect(
      mcpToolSchemas.get_appointment_history.safeParse({ patientId }).success,
    ).toBe(false);
    expect(
      mcpToolSchemas.get_pulse_history.safeParse({ patientId, days: 30 }).success,
    ).toBe(false);
  });

  it("discovers the read-only tool registry over the MCP protocol", async () => {
    const user = { _id: new ObjectId(), role: "PATIENT" };
    const server = createMedicalMcpServer({ user });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client(
      { name: "test-client", version: "1.0.0" },
      { capabilities: {} },
    );
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
        "get_appointment_history",
        "get_latest_lab_results",
        "get_medication_history",
        "get_patient_profile",
        "get_prescription_details",
        "get_pulse_history",
        "search_medical_records",
        "search_patient_knowledge_graph",
      ]);
      expect(tools.tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("rejects cross-patient requests before reading data", async () => {
    const user = { _id: new ObjectId(), role: "PATIENT" };
    const server = createMedicalMcpServer({ user });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client(
      { name: "test-client", version: "1.0.0" },
      { capabilities: {} },
    );
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const result = await client.callTool({
          name: "get_patient_profile",
          arguments: { patientId: new ObjectId().toHexString() },
        });
      expect(result.isError).toBe(true);
      expect(result.content).toContainEqual(
        expect.objectContaining({ text: "Patients can access only their own records" }),
      );
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("rejects doctors whose professional account is not approved", async () => {
    const user = {
      _id: new ObjectId(),
      role: "DOCTOR",
      professionalStatus: "PENDING",
    };
    const server = createMedicalMcpServer({ user });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client(
      { name: "test-client", version: "1.0.0" },
      { capabilities: {} },
    );
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const result = await client.callTool({
        name: "get_latest_lab_results",
        arguments: { patientId: new ObjectId().toHexString() },
      });
      expect(result.isError).toBe(true);
      expect(result.content).toContainEqual(
        expect.objectContaining({ text: "An admin-reviewed provider account is required" }),
      );
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("keeps Pulse history patient-only, matching the existing Pulse API", async () => {
    const user = {
      _id: new ObjectId(),
      role: "DOCTOR",
      professionalStatus: "APPROVED",
    };
    const server = createMedicalMcpServer({ user });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client(
      { name: "test-client", version: "1.0.0" },
      { capabilities: {} },
    );
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const result = await client.callTool({
        name: "get_pulse_history",
        arguments: { days: 30 },
      });
      expect(result.isError).toBe(true);
      expect(result.content).toContainEqual(
        expect.objectContaining({ text: "Patient account required" }),
      );
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("maps discovered medical tools to Groq while pinning patient identity server-side", async () => {
    const user = { _id: new ObjectId(), role: "PATIENT" };
    const adapter = await createGroqMedicalToolAdapter(
      user,
      String(user._id),
    );
    try {
      expect(adapter.tools).toHaveLength(5);
      expect(adapter.tools.map((tool) => tool.function.name)).toContain(
        "search_patient_knowledge_graph",
      );
      expect(
        adapter.tools.every(
          (tool) => !JSON.stringify(tool.function.parameters).includes("patientId"),
        ),
      ).toBe(true);
    } finally {
      await adapter.close();
    }
  });
});
