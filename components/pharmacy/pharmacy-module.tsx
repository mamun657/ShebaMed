"use client";

import { useState } from "react";
import { DemoBadge, StatusBadge, Tabs, useToast } from "@/components/ui/demo-kit";
import {
  pharmacyFixtures,
  type PharmacyFixture,
  type PharmacyOrderFixture,
} from "@/demo/pharmacy-fixtures";
import {
  Localize,
  translate,
  translateTemplate,
  useI18n,
} from "@/lib/i18n";
import { formatDemoDate } from "@/lib/demo-ui";
import { PharmacyDirectory } from "./pharmacy-directory";
import { PharmacyOrderPreview } from "./pharmacy-order-preview";

const tabs = [
  { id: "directory", label: "Find a pharmacy" },
  { id: "order", label: "Order medicine" },
  { id: "orders", label: "My orders" },
];

export function PharmacyModule() {
  const { locale } = useI18n();
  const [tab, setTab] = useState("directory");
  const [selectedPharmacy, setSelectedPharmacy] =
    useState<PharmacyFixture | null>(pharmacyFixtures[0]);
  const [orders, setOrders] = useState<PharmacyOrderFixture[]>([]);
  const { pushToast, toastRegion } = useToast();

  return (
    <Localize>
      <section className="pharm-module">
      <div className="demo-module-toolbar">
        <DemoBadge kind="demo" />
      </div>
      <div className="notice">
        Pharmacy profiles, availability, and order statuses are synthetic.
        No live stock or pharmacy service is connected.
      </div>
      <Tabs items={tabs} value={tab} onChange={setTab} ariaLabel="Patient pharmacy">
        {tab === "directory" ? (
          <PharmacyDirectory
            chosenPharmacy={selectedPharmacy}
            onChoose={(pharmacy) => {
              setSelectedPharmacy(pharmacy);
              pushToast(translate("Demo pharmacy selected.", locale));
            }}
          />
        ) : tab === "order" ? (
          <PharmacyOrderPreview
            initialPharmacy={selectedPharmacy}
            onBrowsePharmacies={() => setTab("directory")}
            onComplete={(order) => {
              setOrders((current) => [order, ...current]);
              pushToast(translate("Demo request added to My orders.", locale));
            }}
          />
        ) : (
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>My medicine requests</h2>
                <p>Order status is illustrative and does not represent a real purchase.</p>
              </div>
              <DemoBadge kind="preview" />
            </div>
            {orders.length ? (
              <div className="pharm-order-list">
                {orders.map((order) => (
                  <article className="pharm-order-card" key={order.id}>
                    <div>
                      <h3 className="medical-value">{order.pharmacyName}</h3>
                      <p>
                        {translateTemplate(
                          "Request {id}",
                          { id: order.id },
                          locale,
                        )}
                      </p>
                      <small>
                        <span className="medical-value">{order.medicines.length}</span>{" "}
                        {translate(
                          order.medicines.length === 1
                            ? "demo medicine item"
                            : "demo medicine items",
                          locale,
                        )}{" "}
                        ·{" "}
                        <span className="medical-value">{formatDemoDate(order.date)}</span>
                      </small>
                    </div>
                    <StatusBadge status={order.status} />
                    <span className="medical-value">{order.patientName}</span>
                  </article>
                ))}
              </div>
            ) : (
              <div className="empty-state">
                <h3>No demo orders yet</h3>
                <p>Start a sample request to view its local status here.</p>
              </div>
            )}
          </section>
        )}
      </Tabs>
      {toastRegion}
      </section>
    </Localize>
  );
}
