"use client";

import { Clock3, MapPin, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DemoBadge, Modal } from "@/components/ui/demo-kit";
import type { PharmacyFixture } from "@/demo/pharmacy-fixtures";
import {
  Localize,
  type Locale,
  translate,
  translateTemplate,
  useI18n,
} from "@/lib/i18n";

export function pharmacyLocation(pharmacy: PharmacyFixture, locale: Locale) {
  const distance = pharmacy.distance.replace(/\s*km\s*·\s*demo$/i, "");
  return `${translate(pharmacy.area, locale)} · ${translateTemplate(
    "{distance} km · demo",
    { distance },
    locale,
  )}`;
}

function demoRating(value: string, locale: "en" | "bn") {
  return translateTemplate(
    "{rating} (demo)",
    { rating: value.replace(/\s*\(demo\)$/i, "") },
    locale,
  );
}

function openingHours(value: string, locale: "en" | "bn") {
  const [placeholder, hours] = value.split(" · ");
  return `${translate(placeholder, locale)} · ${hours}`;
}

export function PharmacyCard({
  pharmacy,
  selected,
  onChoose,
}: {
  pharmacy: PharmacyFixture;
  selected: boolean;
  onChoose: (pharmacy: PharmacyFixture) => void;
}) {
  const { locale } = useI18n();

  return (
    <Localize>
      <article className="pharm-card">
      <span className="round-icon pharm-store-icon"><Store size={19} /></span>
      <div className="pharm-card-info">
        <h3 className="medical-value">{pharmacy.name}</h3>
        <p>
          <MapPin size={15} />{" "}
          <span>{pharmacyLocation(pharmacy, locale)}</span>
        </p>
        <small>★ {demoRating(pharmacy.ratingDemo, locale)} · fictional rating</small>
        <small className="pharm-stock-placeholder">{pharmacy.availability}</small>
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
  const { locale } = useI18n();

  return (
    <Modal open={open && Boolean(pharmacy)} onClose={onClose} title="Pharmacy details">
      {pharmacy && (
        <div className="pharm-profile">
          <DemoBadge kind="demo" />
          <h3 className="medical-value">{pharmacy.name}</h3>
          <p className="medical-value">{pharmacy.address}</p>
          <p>
            <MapPin size={16} />{" "}
            <span>{pharmacyLocation(pharmacy, locale)}</span>
          </p>
          <p>
            <Clock3 size={16} /> Opening hours:{" "}
            <span>{openingHours(pharmacy.openingHours, locale)}</span>
          </p>
          <div className="notice">{pharmacy.availability}</div>
          <p>
            Rating: {demoRating(pharmacy.ratingDemo, locale)} · fictional demo rating, not a real review.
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
