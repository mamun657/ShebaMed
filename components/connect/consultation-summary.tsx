import { DemoBadge, StatusBadge } from "@/components/ui/demo-kit";
import type { AppointmentFixture } from "@/demo/appointment-fixtures";
import { Localize, translate, useI18n } from "@/lib/i18n";
import { formatDemoDateTime } from "@/lib/demo-ui";

export function ConsultationSummary({
  appointment,
}: {
  appointment: AppointmentFixture;
}) {
  const { locale } = useI18n();

  return (
    <Localize>
      <article className="panel connect-summary">
      <div className="panel-heading">
        <div>
          <h2>Consultation summary preview</h2>
          <p>Fictional summary · no clinical note or prescription was created.</p>
        </div>
        <DemoBadge kind="preview" />
      </div>
      <dl className="demo-detail-list">
        <dt>Doctor</dt><dd className="medical-value">{appointment.doctorName}</dd>
        <dt>Appointment</dt><dd>{formatDemoDateTime(appointment.date, appointment.time)} · {translate(appointment.mode, locale)}</dd>
        <dt>Status</dt><dd><StatusBadge status={appointment.status} /></dd>
        <dt>Clinical note preview</dt>
        <dd>Fictional consultation summary placeholder for demonstration.</dd>
        <dt>Prescription preview</dt>
        <dd>No real prescription issued · preview only.</dd>
        <dt>Follow-up</dt>
        <dd>Follow-up recommendation placeholder.</dd>
      </dl>
      </article>
    </Localize>
  );
}
