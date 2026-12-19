import { Localize } from "@/lib/i18n";

export function PulseSafety() {
  return (
    <Localize>
      <section className="panel pulse-safety-panel">
        <h2>Important limitations</h2>
        <ul>
          <li>This camera PPG estimate is for general wellness only; it is not clinically validated or a medical-device measurement.</li>
          <li>It cannot diagnose arrhythmia, AFib, or other conditions and does not measure blood pressure or oxygen saturation.</li>
          <li>Hardware, torch access, skin contact, movement, lighting, and browser support affect whether a signal can be measured.</li>
          <li>Do not use the result to make treatment decisions or delay urgent care.</li>
        </ul>
      </section>
    </Localize>
  );
}
