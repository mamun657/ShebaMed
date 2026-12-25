import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/auth", () => ({
  currentUser: vi.fn(),
}));

import { GET } from "../app/api/medical-graph/route";
import { currentUser } from "../lib/auth";
import { AppError } from "../lib/security";

const mockedCurrentUser = vi.mocked(currentUser);

describe("medical graph authorization route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("does not accept a client-selected patient identity", async () => {
    const response = await GET(
      new Request(
        `http://localhost/api/medical-graph?patientId=${new ObjectId().toHexString()}`,
      ),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mockedCurrentUser).not.toHaveBeenCalled();
  });

  it("rejects requests without an authenticated session", async () => {
    mockedCurrentUser.mockRejectedValue(
      new AppError(401, "Authentication required."),
    );

    const response = await GET(
      new Request("http://localhost/api/medical-graph"),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("rejects non-patient roles before loading graph records", async () => {
    mockedCurrentUser.mockResolvedValue({
      _id: new ObjectId(),
      role: "DOCTOR",
    } as Awaited<ReturnType<typeof currentUser>>);

    const response = await GET(
      new Request("http://localhost/api/medical-graph"),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
});
