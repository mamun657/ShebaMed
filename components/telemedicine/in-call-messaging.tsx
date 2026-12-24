"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ConnectionState, Room, RoomEvent } from "livekit-client";
import { api } from "@/lib/client-api";
import { Localize } from "@/lib/i18n";

type MessageType =
  | "TEXT"
  | "ACCESS_REQUEST"
  | "SHARING_CODE"
  | "ACCESS_STATUS"
  | "DELIVERY_ACK";
type DoctorCapability =
  | "READ_RECORDS"
  | "QUERY_MEDICAL_HISTORY"
  | "ADD_CLINICAL_DOCUMENT"
  | "CREATE_OUTPATIENT_ENCOUNTER";
const inCallRequestedCapabilities: DoctorCapability[] = [
  "READ_RECORDS",
  "QUERY_MEDICAL_HISTORY",
];
type WireMessage = {
  version: 1;
  appointmentId: string;
  type: MessageType;
  messageId?: string;
  ackId?: string;
  requestedCapabilities?: DoctorCapability[];
  text?: string;
  code?: string;
};
type CallMessage = {
  id: string;
  type: MessageType;
  sender: string;
  delivered?: boolean;
  text?: string;
  code?: string;
};
type AccessStatus = {
  requests: Array<{
    doctorId?: string;
    patientId?: string;
    status: string;
    createdAt: string;
  }>;
  grants: Array<{
    doctorId?: string;
    patientId: string;
    revokedAt: string | null;
    expiresAt: string;
  }>;
};

function isWireMessage(value: unknown): value is WireMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as Partial<WireMessage>;
  return (
    message.version === 1 &&
    typeof message.appointmentId === "string" &&
    ["TEXT", "ACCESS_REQUEST", "SHARING_CODE", "ACCESS_STATUS", "DELIVERY_ACK"].includes(
      message.type ?? "",
    ) &&
    (message.messageId === undefined || typeof message.messageId === "string") &&
    (message.ackId === undefined || typeof message.ackId === "string") &&
    (message.requestedCapabilities === undefined ||
      (Array.isArray(message.requestedCapabilities) &&
        message.requestedCapabilities.every((capability) =>
          inCallRequestedCapabilities.includes(capability),
        ))) &&
    (message.text === undefined || typeof message.text === "string") &&
    (message.code === undefined || typeof message.code === "string")
  );
}

export function InCallMessaging({
  room,
  appointmentId,
  role,
  connected,
}: {
  room: Room | null;
  appointmentId: string;
  role: "patient" | "doctor";
  connected: boolean;
}) {
  const [messages, setMessages] = useState<CallMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [accessStatus, setAccessStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(true);

  const receive = useCallback(
    (payload: Uint8Array, participant?: { name?: string; identity: string }) => {
      try {
        const parsed: unknown = JSON.parse(new TextDecoder().decode(payload));
        if (
          !isWireMessage(parsed) ||
          parsed.appointmentId !== appointmentId ||
          (parsed.text !== undefined && parsed.text.length > 1000) ||
          (parsed.code !== undefined && parsed.code.length > 100)
        )
          return;
        if (parsed.type === "DELIVERY_ACK" && parsed.ackId) {
          setMessages((previous) =>
            previous.map((message) =>
              message.id === parsed.ackId
                ? { ...message, delivered: true }
                : message,
            ),
          );
          return;
        }
        if (!parsed.messageId) return;
        const sender = participant?.name || "Other participant";
        const message: CallMessage = {
          ...parsed,
          id: parsed.messageId,
          sender,
        };
        setMessages((previous) =>
          previous.some((item) => item.id === message.id)
            ? previous
            : [...previous.slice(-49), message],
        );
        if (room?.state === ConnectionState.Connected)
          void room.localParticipant.publishData(
            new TextEncoder().encode(JSON.stringify({
              version: 1,
              appointmentId,
              type: "DELIVERY_ACK",
              ackId: parsed.messageId,
            })),
            { reliable: true, topic: "shebamed-consultation" },
          ).catch(() => {});
      } catch {
        // Ignore malformed, untrusted packets from the appointment channel.
      }
    },
    [appointmentId, room],
  );

  useEffect(() => {
    if (!room) return;
    room.on(RoomEvent.DataReceived, receive);
    return () => {
      room.off(RoomEvent.DataReceived, receive);
    };
  }, [receive, room]);

  useEffect(() => {
    if (!room || !connected) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refreshStatus = async () => {
      const peer = room.remoteParticipants.values().next().value;
      if (!peer) {
        timer = setTimeout(refreshStatus, 5000);
        return;
      }
      const peerPrefix = role === "patient" ? "doctor-" : "patient-";
      if (!peer.identity.startsWith(peerPrefix)) {
        setAccessStatus("");
        timer = setTimeout(refreshStatus, 5000);
        return;
      }
      const peerId = peer.identity.slice(peerPrefix.length);
      try {
        const access = (await api("access")) as AccessStatus;
        if (!active) return;
        const peerRequests = access.requests.filter((request) =>
          role === "patient"
            ? request.doctorId === peerId
            : request.patientId === peerId,
        );
        const latest = peerRequests.sort(
          (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
        )[0];
        const grant = access.grants.find(
          (item) =>
            (role === "patient"
              ? item.doctorId === peerId
              : item.patientId === peerId) &&
            !item.revokedAt &&
            Date.parse(item.expiresAt) > Date.now(),
        );
        const revokedGrant = access.grants.some(
          (item) =>
            (role === "patient"
              ? item.doctorId === peerId
              : item.patientId === peerId) &&
            !!item.revokedAt,
        );
        setAccessStatus(
          grant
            ? "Medical-record access is approved and active."
            : revokedGrant
              ? "Medical-record access was revoked."
              : latest?.status === "PENDING"
                ? "Waiting for patient approval."
                : latest?.status === "REJECTED"
                  ? "The access request was rejected."
                  : latest?.status === "APPROVED"
                    ? "The access grant has expired."
                    : "",
        );
      } catch {
        if (active) setAccessStatus("Access status could not be refreshed.");
      }
      if (active) timer = setTimeout(refreshStatus, 5000);
    };
    void refreshStatus();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [connected, role, room]);

  const publish = useCallback(
    async (
      type: MessageType,
      payload: {
        text?: string;
        code?: string;
        requestedCapabilities?: DoctorCapability[];
      },
    ) => {
      if (!room || room.state !== ConnectionState.Connected) {
        setError("Messaging is unavailable while the call is disconnected.");
        return false;
      }
      const messageId = crypto.randomUUID();
      const body: WireMessage = {
        version: 1,
        appointmentId,
        type,
        messageId,
        ...payload,
      };
      try {
        await room.localParticipant.publishData(
          new TextEncoder().encode(JSON.stringify(body)),
          { reliable: true, topic: "shebamed-consultation" },
        );
        setMessages((previous) => [
          ...previous.slice(-49),
          { ...body, id: messageId, sender: "You", delivered: false },
        ]);
        setError("");
        return true;
      } catch {
        setError("Message could not be sent. Check the connection and try again.");
        return false;
      }
    },
    [appointmentId, room],
  );

  const submitCode = async (code: string) => {
    setBusy(true);
    setError("");
    try {
      await api("access/request", "POST", {
        code,
        requestedCapabilities: inCallRequestedCapabilities,
      });
      setStatus("Access request sent. The patient must approve it.");
      await publish("ACCESS_STATUS", {
        text: "The access request was sent. The patient must approve it.",
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The access request failed.");
    } finally {
      setBusy(false);
    }
  };

  const shareCode = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await api("access/code", "POST");
      if (await publish("SHARING_CODE", { code: result.code }))
        setStatus("Sharing code sent in this consultation. It does not grant access.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "A sharing code could not be created.");
    } finally {
      setBusy(false);
    }
  };

  const sendText = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || text.length > 1000) return;
    if (await publish("TEXT", { text })) setDraft("");
  };

  const requestSent = messages.some((message) => message.type === "ACCESS_REQUEST");

  return (
    <Localize>
      <section className="in-call-messaging" aria-label="Chat and medical records">
        <div className="in-call-messaging-heading">
          <div>
            <h3>Chat &amp; Medical Records</h3>
            <small role="status">{connected ? "Connected to this appointment" : "Waiting for a secure connection"}</small>
          </div>
          <button
            type="button"
            className="button outline"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? "Hide chat" : "Open chat"}
          </button>
        </div>
        {expanded && (
          <>
            <div className="in-call-messages" role="log" aria-live="polite" aria-relevant="additions">
              {messages.length === 0 && <p className="muted-line">Messages are temporary and are not saved.</p>}
              {messages.map((message) => (
                <article className="in-call-message" key={message.id}>
                  <strong>{message.sender}</strong>
                  {message.type === "SHARING_CODE" && message.code ? (
                    <>
                      <code>{message.code}</code>
                      {role === "doctor" && (
                        <button
                          type="button"
                          className="button primary"
                          disabled={busy}
                          onClick={() => void submitCode(message.code!)}
                        >
                          Submit sharing code
                        </button>
                      )}
                    </>
                  ) : (
                    <p>{message.text ?? (message.type === "ACCESS_REQUEST" ? "Requested medical-record access." : "")}</p>
                  )}
                  {message.sender === "You" && (
                    <small>{message.delivered ? "Delivered" : "Sent"}</small>
                  )}
                </article>
              ))}
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            {status && <p className="notice" role="status">{status}</p>}
            {accessStatus && <p className="in-call-access-status" role="status">{accessStatus}</p>}
            {role === "doctor" ? (
              <button
                type="button"
                className="button outline"
                disabled={!connected || busy}
                onClick={() => void publish("ACCESS_REQUEST", {
                  text: "The doctor is requesting access to your medical records. Requested permissions: read records and search medical history. You decide what to allow; sharing a code does not grant access.",
                  requestedCapabilities: inCallRequestedCapabilities,
                })}
              >
                Request Medical Records Access
              </button>
            ) : requestSent ? (
              <div className="in-call-access-actions">
                <p className="muted-line">The doctor requested a temporary code. Access still requires your approval.</p>
                <button
                  type="button"
                  className="button primary"
                  disabled={!connected || busy}
                  onClick={() => void shareCode()}
                >
                  Create and send sharing code
                </button>
                <Link href="/patient/doctor-access" target="_blank" rel="noreferrer">
                  Review or approve access in Doctor Access
                </Link>
              </div>
            ) : null}
            {role === "doctor" && messages.some((message) => message.type === "SHARING_CODE") && (
              <Link href="/doctor/requests" target="_blank" rel="noreferrer">
                View request status
              </Link>
            )}
            <form className="in-call-message-form" onSubmit={(event) => void sendText(event)}>
              <label>
                Message
                <input
                  value={draft}
                  maxLength={1000}
                  onChange={(event) => setDraft(event.target.value)}
                  disabled={!connected}
                />
              </label>
              <button type="submit" className="button primary" disabled={!connected || busy || !draft.trim()}>
                Send
              </button>
            </form>
          </>
        )}
      </section>
    </Localize>
  );
}
