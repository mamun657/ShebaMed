import { Localize } from "@/lib/i18n";

export function PulseSafety() {
  return (
    <Localize>
      <section className="panel pulse-safety-panel">
      <h2>Wellness and safety</h2>
      <ul>
        <li>This is a wellness estimate only and is not a medical diagnostic device.</li>
        <li>It is not suitable for diagnosing arrhythmia or AFib.</li>
        <li>This feature does not measure blood pressure or SpO2.</li>
        <li>Never use a demo result to make a health decision or delay care.</li>
        <li>Any future real implementation will require compatible hardware and clinical validation.</li>
      </ul>
      </section>
    </Localize>
  );
}
