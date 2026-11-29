"use client";

import { CalendarDays, CheckCircle2, Clock3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DemoBadge, Modal, StatusBadge } from "@/components/ui/demo-kit";
import type { DoctorFixture } from "@/demo/doctor-fixtures";
import { isSlotBookable } from "@/lib/demo-ui";
import { translate, translateTemplate, useI18n } from "@/lib/i18n";

export function DoctorProfile({
  doctor,
  open,
  onClose,
  onBook,
}: {
  doctor: DoctorFixture | null;
  open: boolean;
  onClose: () => void;
  onBook: (doctor: DoctorFixture) => void;
}) {
  const { locale } = useI18n();

  return (
    <Modal
      open={open && Boolean(doctor)}
      onClose={onClose}
      title="Doctor profile"
      className="connect-profile-modal"
    >
      {doctor && (
        <div className="connect-doctor-profile">
          <div className="connect-profile-heading">
            <span className="connect-avatar connect-avatar-large" aria-hidden="true">
              {doctor.name
                .replace("Dr. ", "")
                .split(" ")
                .slice(0, 2)
                .map((part) => part[0])
                .join("")}
            </span>
            <div>
              <h3 className="medical-value">{doctor.name}</h3>
              <p>
                <span>{doctor.specialty}</span> ·{" "}
                <span className="medical-value">{doctor.experienceYears}</span>{" "}
                years’ experience
              </p>
              <DemoBadge kind="demo" />
            </div>
          </div>
          <p className="medical-value">{doctor.biography}</p>
          <section>
            <h4>Overview and specialization</h4>
            <p>
              <span>{doctor.specialty}</span> · fictional specialist profile for demo purposes.
            </p>
          </section>
          <section>
            <h4>Education &amp; credentials</h4>
            <ul>
              {doctor.education.map((item) => (
                <li key={item}>
                  {item.startsWith("DEMO-") ? (
                    <span className="medical-value">{item}</span>
                  ) : (
                    item
                  )}
                </li>
              ))}
            </ul>
            <small>{doctor.credentialPlaceholder}</small>
          </section>
          <section>
            <h4>Availability</h4>
            <p>
              <CalendarDays size={16} />{" "}
              <StatusBadge status={doctor.availability} /> · schedule is synthetic
            </p>
            <div className="connect-slot-preview">
              {doctor.slots.slice(0, 4).map((slot) => (
                <span className={isSlotBookable(slot, doctor.bookedSlots) ? "" : "is-booked"} key={slot}>
                  <Clock3 size={14} /> <span className="medical-value">{slot}</span>
                  {!isSlotBookable(slot, doctor.bookedSlots) && " · Booked"}
                </span>
              ))}
            </div>
          </section>
          <div className="connect-profile-meta">
            <span><CheckCircle2 size={16} /> Demo profile · fictional</span>
            <span>
              Rating{" "}
              {translateTemplate(
                "{rating} (demo)",
                { rating: doctor.ratingDemo.replace(/\s*\(demo\)$/i, "") },
                locale,
              )}
            </span>
            <span>{translate(doctor.consultationFeePlaceholder, locale)}</span>
          </div>
          <div className="demo-actions">
            <Button variant="outline" onClick={onClose}>Close</Button>
            <Button onClick={() => onBook(doctor)}>Book appointment</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
