import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/client-api";
import { loadWorkspace, workspacePlan } from "../lib/workspace-load";

const session = { user: { _id: "patient-1", role: "PATIENT" } };
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};
function setup(route = "dashboard", role = "patient", patientId = "") {
  const controller = new AbortController();
  const options = {
    route, role, patientId, signal: controller.signal,
    read: vi.fn(async (_path: string, _signal: AbortSignal): Promise<unknown> => session),
    onSession: vi.fn(), onData: vi.fn(), onError: vi.fn(),
    onRedirect: vi.fn(), onSettled: vi.fn(),
  };
  return { options, controller };
}

describe("workspace loading", () => {
  it.each([
    ["records", ["records?patientId=patient-1"]],
    ["timeline", ["records?patientId=patient-1"]],
    ["records/upload", []],
    ["records/selected", ["records/selected?patientId=patient-1"]],
    ["doctor-access", ["access", "records?patientId=patient-1"]],
    ["ai-assistant", []],
    ["pulse", []],
  ])("loads only the endpoints the %s page needs", async (route, paths) => {
    const { options } = setup(route);
    await loadWorkspace(options);
    expect(options.read.mock.calls.map(([path]) => path)).toEqual(["auth/me?profile=0", ...paths]);
    expect(options.onSettled).toHaveBeenCalledOnce();
  });

  it("distinguishes optional patient selection, account, admin and demo data", () => {
    expect(workspacePlan("doctor", "history", "")).toMatchObject({ access: true, records: false });
    expect(workspacePlan("doctor", "patients/selected/history", "selected")).toMatchObject({ access: true, records: true });
    expect(workspacePlan("doctor", "encounters", "selected")).toMatchObject({ access: true, records: false });
    expect(workspacePlan("doctor", "appointments", "selected")).toMatchObject({ access: false, records: false });
    expect(workspacePlan("pharmacy", "encounters", "selected")).toMatchObject({ access: true, records: true });
    expect(workspacePlan("pharmacy", "orders", "selected")).toMatchObject({ access: false, records: false });
    expect(workspacePlan("pharmacy", "profile", "selected")).toMatchObject({ access: false, records: false, profile: true });
    expect(workspacePlan("admin", "audit", "")).toMatchObject({ access: false, records: false, admin: "audit" });
  });

  it("does not start data until authenticated, then starts both reads and delivers a partial result", async () => {
    const { options } = setup();
    const auth = deferred<typeof session>();
    const access = deferred<{ grants: [] }>();
    const records = { records: [] };
    options.read.mockReturnValueOnce(auth.promise)
      .mockReturnValueOnce(access.promise).mockResolvedValueOnce(records);
    const load = loadWorkspace(options);
    expect(options.read).toHaveBeenCalledOnce();
    auth.resolve(session);
    await vi.waitFor(() => expect(options.onData).toHaveBeenCalledWith("records", records));
    expect(options.read).toHaveBeenCalledTimes(3);
    expect(options.onSettled).not.toHaveBeenCalled();
    access.resolve({ grants: [] });
    await load;
    expect(options.onSettled).toHaveBeenCalledOnce();
  });

  it("settles when auth fails and continues after a nonfatal data failure", async () => {
    const offline = new Error("offline");
    const { options } = setup();
    options.read.mockRejectedValueOnce(offline);
    await loadWorkspace(options);
    expect(options.onError).toHaveBeenCalledWith(offline, undefined);
    expect(options.read).toHaveBeenCalledOnce();
    expect(options.onSettled).toHaveBeenCalledOnce();
    options.read.mockReset()
      .mockResolvedValueOnce(session).mockRejectedValueOnce(offline).mockResolvedValueOnce({ records: [] });
    await loadWorkspace(options);
    expect(options.onError).toHaveBeenCalledWith(offline, "access");
    expect(options.onData).toHaveBeenCalledWith("records", { records: [] });
    expect(options.onSettled).toHaveBeenCalledTimes(2);
  });

  it("does not issue a fetch for already cancelled work or publish a late response", async () => {
    const prior = setup("records");
    const delayed = deferred<unknown>();
    prior.options.read.mockResolvedValueOnce(session).mockReturnValueOnce(delayed.promise);
    const running = loadWorkspace(prior.options);
    await vi.waitFor(() => expect(prior.options.read).toHaveBeenCalledTimes(2));
    prior.controller.abort();
    delayed.resolve({ records: [{ id: "old" }] });
    await running;
    expect(prior.options.onData).not.toHaveBeenCalled();
    expect(prior.options.onSettled).toHaveBeenCalledOnce();
    await loadWorkspace(prior.options);
    expect(prior.options.read).toHaveBeenCalledTimes(2);
  });

  it.each(["session", "section"])("redirects on an expired %s and settles", async (when) => {
    const { options } = setup("records");
    if (when === "section") options.read.mockResolvedValueOnce(session);
    options.read.mockRejectedValueOnce(new ApiError("expired", 401));
    await loadWorkspace(options);
    expect(options.onRedirect).toHaveBeenCalledExactlyOnceWith("/login");
    expect(options.onData).not.toHaveBeenCalled();
    expect(options.onError).not.toHaveBeenCalled();
    expect(options.onSettled).toHaveBeenCalledOnce();
  });
});
