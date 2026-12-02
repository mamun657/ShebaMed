import type { ReactNode } from "react";
import { Workspace } from "@/components/workspace";

export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ role: string }>;
}) {
  const { role } = await params;
  return ["patient", "doctor", "pharmacy", "admin"].includes(role)
    ? <Workspace role={role} />
    : children;
}
