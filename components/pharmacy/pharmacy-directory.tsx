"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { DemoBadge, EmptyState } from "@/components/ui/demo-kit";
import {
  pharmacyFixtures,
  type PharmacyFixture,
} from "@/demo/pharmacy-fixtures";
import { filterPharmacies } from "@/lib/demo-ui";
import { Localize } from "@/lib/i18n";
import { PharmacyCard, PharmacyProfileModal } from "./pharmacy-card";

export function PharmacyDirectory({
  chosenPharmacy,
  onChoose,
}: {
  chosenPharmacy: PharmacyFixture | null;
  onChoose: (pharmacy: PharmacyFixture) => void;
}) {
  const [query, setQuery] = useState("");
  const [area, setArea] = useState("");
  const [profile, setProfile] = useState<PharmacyFixture | null>(null);
  const pharmacies = useMemo(
    () => filterPharmacies(pharmacyFixtures, { query, area }),
    [query, area],
  );

  return (
    <Localize>
      <section className="pharm-directory">
      <div className="filters pharm-filters">
        <label className="search-input">
          <Search size={17} />
          <input
            aria-label="Search pharmacies"
            placeholder="Search pharmacy or medicine…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <label className="connect-filter-label">
          Area
          <select
            aria-label="Filter pharmacies by area"
            value={area}
            onChange={(event) => setArea(event.target.value)}
          >
            <option value="">All areas</option>
            {Array.from(new Set(pharmacyFixtures.map((item) => item.area))).map(
              (item) => <option className="medical-value" key={item} value={item}>{item}</option>,
            )}
          </select>
        </label>
      </div>
      <div className="connect-directory-note">
        <DemoBadge kind="demo" />
        <span>Stock, locations, opening hours, and ratings are fictional placeholders.</span>
      </div>
      <div className="pharm-card-list">
        {pharmacies.length ? (
          pharmacies.map((pharmacy) => (
            <PharmacyCard
              key={pharmacy.id}
              pharmacy={pharmacy}
              selected={chosenPharmacy?.id === pharmacy.id}
              onChoose={(item) => {
                setProfile(item);
                onChoose(item);
              }}
            />
          ))
        ) : (
          <EmptyState
            title="No demo pharmacies match"
            description="Try another name or area."
          />
        )}
      </div>
      <PharmacyProfileModal
        pharmacy={profile}
        open={Boolean(profile)}
        onClose={() => setProfile(null)}
        onChoose={onChoose}
      />
      </section>
    </Localize>
  );
}
