"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DemoBadge, StatusBadge } from "@/components/ui/demo-kit";
import { Localize } from "@/lib/i18n";

type StockStatus = "In stock" | "Low" | "Out";

interface InventoryItem {
  id: string;
  name: string;
  strength: string;
  status: StockStatus;
}

const initialInventory: InventoryItem[] = [
  { id: "inventory-amlodipine", name: "Amlodipine", strength: "5 mg", status: "In stock" },
  { id: "inventory-metformin", name: "Metformin", strength: "500 mg", status: "Low" },
  { id: "inventory-atorvastatin", name: "Atorvastatin", strength: "10 mg", status: "In stock" },
  { id: "inventory-pantoprazole", name: "Pantoprazole", strength: "40 mg", status: "Out" },
];
const stockStates: StockStatus[] = ["In stock", "Low", "Out"];

export function PharmacyInventory() {
  const [inventory, setInventory] = useState(initialInventory);
  const [query, setQuery] = useState("");
  const filtered = useMemo(
    () =>
      inventory.filter((item) =>
        `${item.name} ${item.strength}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
      ),
    [inventory, query],
  );

  function cycleStatus(id: string) {
    setInventory((current) =>
      current.map((item) => {
        if (item.id !== id) return item;
        const index = stockStates.indexOf(item.status);
        return { ...item, status: stockStates[(index + 1) % stockStates.length] };
      }),
    );
  }

  return (
    <Localize>
      <section className="pharm-inventory">
      <div className="med-module-heading">
        <div>
          <span className="section-kicker">PHARMACY WORKSPACE · PREVIEW</span>
          <h2>Medicine Availability</h2>
          <p>Illustrative availability management · not connected to live stock.</p>
        </div>
        <DemoBadge kind="preview" />
      </div>
      <div className="notice">Synthetic demo stock · no real inventory is read or changed.</div>
      <section className="panel">
        <div className="filters">
          <label className="search-input">
            <Search size={17} />
            <input
              aria-label="Search demo medicine inventory"
              placeholder="Search medicines…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>
        <div className="table-wrap">
          <table className="records-table">
            <thead>
              <tr><th scope="col">Medicine</th><th scope="col">Strength</th><th scope="col">Availability preview</th><th scope="col">Local action</th></tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr key={item.id}>
                  <td className="medical-value">{item.name}</td>
                  <td className="medical-value">{item.strength}</td>
                  <td><StatusBadge status={item.status} /></td>
                  <td>
                    <Button
                      variant="outline"
                      size="small"
                      onClick={() => cycleStatus(item.id)}
                    >
                      Change preview status
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filtered.length && (
            <div className="empty-state"><h3>No demo medicines match</h3><p>Try another search term.</p></div>
          )}
        </div>
      </section>
      </section>
    </Localize>
  );
}
