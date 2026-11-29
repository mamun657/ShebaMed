"use client";

import { Clock3, MapPin, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DemoBadge, Modal } from "@/components/ui/demo-kit";
import type { PharmacyFixture } from "@/demo/pharmacy-fixtures";
import { Localize } from "@/lib/i18n";

export function PharmacyCard({
  pharmacy,
  selected,
  onChoose,
}: {
  pharmacy: PharmacyFixture;
  selected: boolean;
  onChoose: (pharmacy: PharmacyFixture) => void;
}) {
  return (
    <Localize>
      <article className="pharm-card">
      <span className="round-icon pharm-store-icon"><Store size={19} /></span>
      <div className="pharm-card-info">
        <h3 className="medical-value">{pharmacy.name}</h3>
        <p>
          <MapPin size={15} />{" "}
          <span className="medical-value">{pharmacy.area} · {pharmacy.distance}</span>
        </p>
        <small>★ <span className="medical-value">{pharmacy.ratingDemo}</span> · fictional rating</small>
        <small className="pharm-stock-placeholder medical-value">{pharmacy.availability}</small>
      </div>
      <div className="pharm-card-actions">
        <Button
          variant="outline"
          size="small"
          onClick={() => onChoose(pharmacy)}
        >
          View details
        </Button>
        <Button
          size="small"
          aria-pressed={selected}
          onClick={() => onChoose(pharmacy)}
        >
          {selected ? "Selected" : "Choose pharmacy"}
        </Button>
      </div>
      </article>
    </Localize>
  );
}

export function PharmacyProfileModal({
  pharmacy,
  open,
  onClose,
  onChoose,
}: {
  pharmacy: PharmacyFixture | null;
  open: boolean;
  onClose: () => void;
  onChoose: (pharmacy: PharmacyFixture) => void;
}) {
  return (
    <Modal open={open && Boolean(pharmacy)} onClose={onClose} title="Pharmacy details">
      {pharmacy && (
        <div className="pharm-profile">
          <DemoBadge kind="demo" />
          <h3 className="medical-value">{pharmacy.name}</h3>
          <p className="medical-value">{pharmacy.address}</p>
          <p>
            <MapPin size={16} />{" "}
            <span className="medical-value">{pharmacy.area} · {pharmacy.distance}</span>
          </p>
          <p>
            <Clock3 size={16} /> Opening hours:{" "}
            <span className="medical-value">{pharmacy.openingHours}</span>
          </p>
          <div className="notice medical-value">{pharmacy.availability}</div>
          <p>
            Rating: <span className="medical-value">{pharmacy.ratingDemo}</span> · fictional demo rating, not a real review.
          </p>
          <Button
            onClick={() => {
              onChoose(pharmacy);
              onClose();
            }}
          >
            Choose pharmacy
          </Button>
        </div>
      )}
    </Modal>
  );
}
