"use client";

import { useMemo, useState } from "react";
import { ArrowRight, MessageSquare, PackageCheck, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ConfirmDialog,
  DemoBadge,
  Modal,
  StatCard,
  StatusBadge,
  Tabs,
  useToast,
} from "@/components/ui/demo-kit";
import {
  pharmacyOrderFixtures,
  type PharmacyOrderFixture,
} from "@/demo/pharmacy-fixtures";
import { nextOrderStatus } from "@/lib/demo-ui";
import { Localize, translate, useI18n } from "@/lib/i18n";

const dashboardTabs = [
  { id: "requests", label: "Prescription requests" },
  { id: "orders", label: "Incoming orders" },
  { id: "history", label: "Dispensing history (demo)" },
];

export function PharmacyOrders() {
  const { locale } = useI18n();
  const [tab, setTab] = useState("requests");
  const [orders, setOrders] =
    useState<PharmacyOrderFixture[]>(pharmacyOrderFixtures);
  const [selectedOrder, setSelectedOrder] = useState<PharmacyOrderFixture | null>(
    null,
  );
  const [cancelOrder, setCancelOrder] = useState<PharmacyOrderFixture | null>(null);
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<string[]>([
    "Patient message preview: Please confirm availability. (fictional)",
  ]);
  const { pushToast, toastRegion } = useToast();

  const visibleOrders = useMemo(() => {
    if (tab === "requests") {
      return orders.filter((order) => order.status === "Requested");
    }
    if (tab === "history") {
      return orders.filter((order) =>
        ["Completed", "Cancelled"].includes(order.status),
      );
    }
    return orders;
  }, [orders, tab]);

  function updateOrder(id: string, status: PharmacyOrderFixture["status"]) {
    setOrders((current) =>
      current.map((order) =>
        order.id === id ? { ...order, status } : order,
      ),
    );
    setSelectedOrder((current) =>
      current?.id === id ? { ...current, status } : current,
    );
    pushToast(
      translate("Demo order status updated to {status}.", locale).replace(
        "{status}",
        translate(status, locale),
      ),
    );
  }

  function sendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!message.trim()) return;
    setMessages((current) => [...current, `${message.trim()} (local demo message)`]);
    setMessage("");
    pushToast(translate("Message added to the local preview.", locale));
  }

  return (
    <Localize>
      <section className="pharm-workspace">
      <div className="med-module-heading">
        <div>
          <span className="section-kicker">PHARMACY WORKSPACE · DEMO</span>
          <h2>Orders &amp; Requests</h2>
          <p>Manage synthetic requests without accessing real dispensing services.</p>
        </div>
        <DemoBadge kind="demo" />
      </div>
      <div className="stat-grid">
        <StatCard label="Prescription requests" value={orders.filter((item) => item.status === "Requested").length} detail="Synthetic" icon={<PackageCheck size={18} />} />
        <StatCard label="Incoming orders" value={orders.length} detail="Local demo data" />
        <StatCard label="Preparing" value={orders.filter((item) => item.status === "Preparing").length} detail="Preview only" />
        <StatCard label="Pharmacy profile" value="Demo" detail="Fictional location" icon={<Store size={18} />} />
      </div>
      <div className="notice">
        Demo orders and pharmacy stock are synthetic. This workspace is distinct
        from the real Medicine Dispensing Records page.
      </div>
      <section className="panel">
        <Tabs
          items={dashboardTabs}
          value={tab}
          onChange={setTab}
          ariaLabel="Pharmacy request management"
        >
          {visibleOrders.length ? (
            <div className="table-wrap">
              <table className="records-table">
                <thead>
                  <tr>
                    <th scope="col">Request</th>
                    <th scope="col">Patient</th>
                    <th scope="col">Items</th>
                    <th scope="col">Status</th>
                    <th scope="col">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleOrders.map((order) => (
                    <tr key={order.id}>
                      <td className="medical-value">{order.id}</td>
                      <td className="medical-value">{order.patientName}</td>
                      <td>
                        <span className="medical-value">{order.medicines.length}</span>{" "}
                        synthetic items
                      </td>
                      <td><StatusBadge status={order.status} /></td>
                      <td>
                        <Button
                          variant="outline"
                          size="small"
                          onClick={() => setSelectedOrder(order)}
                        >
                          View order
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state">
              <h3>No requests in this view</h3>
              <p>New demo requests appear here when available.</p>
            </div>
          )}
        </Tabs>
      </section>
      {selectedOrder && (
        <Modal
          open={Boolean(selectedOrder)}
          onClose={() => setSelectedOrder(null)}
          title="Demo order details"
          className="pharm-order-details"
        >
          <DemoBadge kind="preview" />
          <dl className="demo-detail-list">
            <dt>Request ID</dt><dd className="medical-value">{selectedOrder.id}</dd>
            <dt>Pharmacy</dt><dd className="medical-value">{selectedOrder.pharmacyName}</dd>
            <dt>Patient</dt><dd className="medical-value">{selectedOrder.patientName}</dd>
            <dt>Status</dt><dd><StatusBadge status={selectedOrder.status} /></dd>
          </dl>
          <div className="table-wrap">
            <table className="records-table">
              <thead><tr><th scope="col">Medicine</th><th scope="col">Quantity</th></tr></thead>
              <tbody>
                {selectedOrder.medicines.map((medicine, index) => (
                  <tr key={`${medicine.name}-${index}`}>
                    <td className="medical-value">{medicine.name} {medicine.strength}</td>
                    <td>
                      <span className="medical-value">{medicine.quantity}</span>{" "}
                      · demo
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!["Completed", "Cancelled"].includes(selectedOrder.status) && (
            <div className="demo-actions">
              <Button
                onClick={() =>
                  updateOrder(
                    selectedOrder.id,
                    nextOrderStatus(selectedOrder.status),
                  )
                }
              >
                Advance status <ArrowRight size={16} />
              </Button>
              <Button
                variant="outline"
                onClick={() => setCancelOrder(selectedOrder)}
              >
                Cancel order
              </Button>
            </div>
          )}
          <section className="pharm-patient-messages">
            <h3><MessageSquare size={17} /> Patient communication preview</h3>
            <ul>
              {messages.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}
            </ul>
            <form onSubmit={sendMessage}>
              <label>
                Add local demo message
                <input value={message} onChange={(event) => setMessage(event.target.value)} />
              </label>
              <Button type="submit" size="small">Add message</Button>
            </form>
          </section>
        </Modal>
      )}
      <ConfirmDialog
        open={Boolean(cancelOrder)}
        title="Cancel this demo order?"
        description="The order status will change locally. No pharmacy request is sent."
        confirmLabel="Cancel order"
        onConfirm={() => {
          if (cancelOrder) updateOrder(cancelOrder.id, "Cancelled");
          setCancelOrder(null);
        }}
        onCancel={() => setCancelOrder(null)}
      />
      {toastRegion}
      </section>
    </Localize>
  );
}
