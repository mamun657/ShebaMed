"use client";

import { useMemo, useState } from "react";
import { BadgeCheck, Search, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DemoBadge, EmptyState, StatusBadge } from "@/components/ui/demo-kit";
import { doctorFixtures, type DoctorFixture } from "@/demo/doctor-fixtures";
import { filterDoctors } from "@/lib/demo-ui";
import {
  Localize,
  translate,
  translateTemplate,
  useI18n,
} from "@/lib/i18n";
import { DoctorProfile } from "./doctor-profile";

export function DoctorDirectory({
  onBook,
}: {
  onBook: (doctor: DoctorFixture) => void;
}) {
  const [query, setQuery] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [mode, setMode] = useState("");
  const [availability, setAvailability] = useState("");
  const [profile, setProfile] = useState<DoctorFixture | null>(null);
  const { locale } = useI18n();
  const doctors = useMemo(
    () =>
      filterDoctors(doctorFixtures, {
        query,
        specialty,
        mode,
        availability,
      }),
    [query, specialty, mode, availability],
  );

  return (
    <Localize>
      <section className="connect-directory">
      <div className="filters connect-filters">
        <label className="search-input">
          <Search size={17} />
          <input
            aria-label="Search doctor by name or specialty"
            placeholder="Search by name or specialty…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <label className="connect-filter-label">
          Specialty
          <select
            aria-label="Filter doctors by specialty"
            value={specialty}
            onChange={(event) => setSpecialty(event.target.value)}
          >
            <option value="">All specialties</option>
            {Array.from(new Set(doctorFixtures.map((doctor) => doctor.specialty))).map(
              (item) => <option key={item} value={item}>{item}</option>,
            )}
          </select>
        </label>
        <label className="connect-filter-label">
          Consultation mode
          <select
            aria-label="Filter consultation mode"
            value={mode}
            onChange={(event) => setMode(event.target.value)}
          >
            <option value="">All modes</option>
            <option value="Video">Video</option>
            <option value="In person">In person</option>
          </select>
        </label>
        <label className="connect-filter-label">
          Availability
          <select
            aria-label="Filter doctor availability"
            value={availability}
            onChange={(event) => setAvailability(event.target.value)}
          >
            <option value="">Any availability</option>
            <option value="Available today">Available today</option>
            <option value="Available tomorrow">Available tomorrow</option>
            <option value="Limited slots">Limited slots</option>
          </select>
        </label>
      </div>
      <div className="connect-directory-note">
        <DemoBadge kind="demo" />
        <span>All profiles, availability, fees, and ratings are fictional demo data.</span>
      </div>
      <div className="connect-doctor-list">
        {doctors.length ? (
          doctors.map((doctor) => (
            <article className="connect-doctor-card" key={doctor.id}>
              <span className="connect-avatar" aria-hidden="true" translate="no">
                {doctor.name.replace("Dr. ", "").split(" ").slice(0, 2).map((part) => part[0]).join("")}
              </span>
              <div className="connect-doctor-details">
                <h3 className="medical-value">{doctor.name}</h3>
                <p>
                  <span>{doctor.specialty}</span> ·{" "}
                  <span className="medical-value">{doctor.experienceYears}</span>
                  + years’ experience
                </p>
                <small>{doctor.qualification}</small>
                <div className="connect-doctor-labels">
                  <span className="badge info"><BadgeCheck size={14} /> Demo profile</span>
                  <StatusBadge status={doctor.availability} />
                  <span className="connect-rating">
                    ★{" "}
                    {translateTemplate(
                      "{rating} (demo)",
                      {
                        rating: doctor.ratingDemo.replace(/\s*\(demo\)$/i, ""),
                      },
                      locale,
                    )}
                  </span>
                </div>
              </div>
              <div className="connect-doctor-booking">
                <span>{translate(doctor.consultationFeePlaceholder, locale)}</span>
                <small>
                  {doctor.consultationModes
                    .map((item) => translate(item, locale))
                    .join(" · ")}
                </small>
                <div className="connect-card-actions">
                  <Button variant="outline" size="small" onClick={() => setProfile(doctor)}>
                    View profile
                  </Button>
                  <Button size="small" onClick={() => onBook(doctor)}>
                    <Video size={15} /> Book appointment
                  </Button>
                </div>
              </div>
            </article>
          ))
        ) : (
          <EmptyState
            title="No demo doctors match"
            description="Try another name, specialty, consultation mode, or availability filter."
          />
        )}
      </div>
      <DoctorProfile
        doctor={profile}
        open={Boolean(profile)}
        onClose={() => setProfile(null)}
        onBook={(doctor) => {
          setProfile(null);
          onBook(doctor);
        }}
      />
      </section>
    </Localize>
  );
}
