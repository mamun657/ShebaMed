import { ApiError } from "./client-api";

export function workspacePlan(role: string, route: string, patientId: string) {
  const path = route.split("/").filter(Boolean);
  const [section = "dashboard", sub] = path;
  const provider = role === "doctor" || role === "pharmacy";
  const demo =
    (role === "patient" && ["medications", "pulse", "consult", "pharmacy"].includes(section)) ||
    (role === "doctor" && ["appointments", "consultations"].includes(section)) ||
    (role === "pharmacy" && ["orders", "inventory"].includes(section));
  const upload = section === "upload" || (section === "records" && sub === "upload");
  const detail = section === "records" && sub && !upload ? sub : "";
  const account = ["profile", "settings"].includes(section);
  const accessPage = ["doctor-access", "requests", "patients"].includes(section) && !sub;
  const ai = path.includes("ai-assistant");
  const encounter = path.includes("encounters");
  const access = provider
    ? !demo && !account
    : role === "patient" && (section === "dashboard" || accessPage);
  const records = !upload && !detail && !demo && !account && !ai && (
    role === "patient" ||
    (provider && !!patientId && !accessPage && (!encounter || role === "pharmacy"))
  );
  return {
    profile:
      section === "profile" ||
      (role === "pharmacy" && section === "dashboard") ||
      (role === "doctor" && ["appointments", "consultations"].includes(section)),
    access,
    records,
    detail,
    admin: role === "admin" && !account ? section === "dashboard" ? "overview" : section : "",
  };
}

type Session = { user: { _id: string; role: string }; profile?: unknown };
export type WorkspaceResource = "access" | "records" | "detail" | "admin";

export async function loadWorkspace<S extends Session>({
  role, route, patientId, signal, read, onSession, onData, onError, onRedirect, onSettled,
}: {
  role: string;
  route: string;
  patientId: string;
  signal: AbortSignal;
  read: (path: string, signal: AbortSignal) => Promise<unknown>;
  onSession: (session: S) => void;
  onData: (resource: WorkspaceResource, data: unknown) => void;
  onError: (error: unknown, resource?: WorkspaceResource) => void;
  onRedirect: (url: string) => void;
  onSettled: () => void;
}) {
  let redirected = false;
  const active = () => !signal.aborted && !redirected;
  function failure(error: unknown, resource?: WorkspaceResource) {
    if (!active()) return;
    if (error instanceof ApiError && error.status === 401) {
      redirected = true;
      onRedirect("/login");
    } else {
      onError(error, resource);
    }
  }
  try {
    if (!active()) return;
    const plan = workspacePlan(role, route, patientId);
    const me = await read(plan.profile ? "auth/me" : "auth/me?profile=0", signal) as S;
    if (!active()) return;
    if (me.user.role.toLowerCase() !== role) {
      redirected = true;
      onRedirect("/" + me.user.role.toLowerCase() + "/dashboard");
      return;
    }
    onSession(me);
    if (!active()) return;
    const target = role === "patient" ? me.user._id : patientId;
    const query = target ? "?patientId=" + encodeURIComponent(target) : "";
    const endpoints: [WorkspaceResource, string | false][] = [
      ["access", plan.access && "access"],
      ["records", plan.records && "records" + query],
      ["detail", !!plan.detail && "records/" + encodeURIComponent(plan.detail) + query],
      ["admin", !!plan.admin && "admin/" + encodeURIComponent(plan.admin)],
    ];
    await Promise.all(endpoints.map(async ([resource, endpoint]) => {
      if (!endpoint) return;
      try {
        const data = await read(endpoint, signal);
        if (active()) onData(resource, data);
      } catch (error) {
        failure(error, resource);
      }
    }));
  } catch (error) {
    failure(error);
  } finally {
    onSettled();
  }
}
