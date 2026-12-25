import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { db, ensureSchemaForRuntime } from "@/lib/db";
import { AppError, allowedRecords, audit, authorize, checkOrigin, rateLimit } from "@/lib/security";
import { retrieveMedicalGraphVisualizationPage } from "@/lib/medical-graph";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const offsetSchema = z.coerce.number().int().min(0).max(100_000);
const privateHeaders = { "Cache-Control": "private, no-store" };

function privateJson(body: unknown, status = 200) {
  return Response.json(body, { status, headers: privateHeaders });
}

export async function GET(request: Request) {
  try {
    if (request.headers.has("origin")) checkOrigin(request);
    const url = new URL(request.url);
    for (const key of url.searchParams.keys()) {
      if (key !== "offset")
        throw new AppError(400, "Only the graph page offset is accepted.");
    }
    const offsetValue = url.searchParams.get("offset");
    const offset = offsetValue === null ? 0 : offsetSchema.parse(offsetValue);
    const user = await currentUser();
    if (user.role !== "PATIENT")
      throw new AppError(403, "Patient account required.");
    const patientId = String(user._id);
    await rateLimit(`medical-graph:${patientId}`, 180);
    await ensureSchemaForRuntime();
    await authorize(user, patientId, "QUERY_MEDICAL_HISTORY");
    const documents = await allowedRecords(
      user,
      patientId,
      "QUERY_MEDICAL_HISTORY",
    );
    const graph = await retrieveMedicalGraphVisualizationPage(
      await db(),
      patientId,
      documents,
      offset,
    );
    await audit(patientId, "MEDICAL_GRAPH_VIEWED", patientId);
    return privateJson(graph);
  } catch (error) {
    if (error instanceof AppError)
      return privateJson({ error: error.message }, error.status);
    if (error instanceof z.ZodError)
      return privateJson(
        { error: error.issues[0]?.message ?? "Invalid graph page offset." },
        400,
      );
    console.error("[medical-graph] request failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return privateJson(
      { error: "The medical graph is temporarily unavailable." },
      503,
    );
  }
}
