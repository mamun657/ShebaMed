export type SpeechEvaluationGroup = "bangla" | "english" | "mixed";
export type SpeechEvaluationSample = {
  group: SpeechEvaluationGroup;
  reference: string;
  hypothesis: string;
};

export type SpeechErrorMetrics = {
  errors: number;
  referenceUnits: number;
  rate: number | null;
};
type SpeechGroupMetrics = {
  sampleCount: number;
  wer: SpeechErrorMetrics;
  cer: SpeechErrorMetrics;
};

export function normalizeSpeechForScoring(text: string) {
  return text
    .normalize("NFC")
    .toLocaleLowerCase("en")
    .replace(/\p{P}/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function editDistance<T>(reference: T[], hypothesis: T[]) {
  let previous = Array.from({ length: hypothesis.length + 1 }, (_, index) =>
    index,
  );
  for (let row = 1; row <= reference.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= hypothesis.length; column += 1) {
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] +
          Number(reference[row - 1] !== hypothesis[column - 1]),
      );
    }
    previous = current;
  }
  return previous[hypothesis.length];
}

function metrics(reference: string, hypothesis: string, unit: "word" | "char") {
  const normalizedReference = normalizeSpeechForScoring(reference);
  const normalizedHypothesis = normalizeSpeechForScoring(hypothesis);
  const referenceUnits =
    unit === "word"
      ? normalizedReference
        ? normalizedReference.split(" ")
        : []
      : Array.from(normalizedReference);
  const hypothesisUnits =
    unit === "word"
      ? normalizedHypothesis
        ? normalizedHypothesis.split(" ")
        : []
      : Array.from(normalizedHypothesis);
  const errors = editDistance(referenceUnits, hypothesisUnits);
  return {
    errors,
    referenceUnits: referenceUnits.length,
    rate: referenceUnits.length
      ? errors / referenceUnits.length
      : null,
  } satisfies SpeechErrorMetrics;
}

function combine(metricsList: SpeechErrorMetrics[]) {
  const errors = metricsList.reduce((total, item) => total + item.errors, 0);
  const referenceUnits = metricsList.reduce(
    (total, item) => total + item.referenceUnits,
    0,
  );
  return {
    errors,
    referenceUnits,
    rate: referenceUnits ? errors / referenceUnits : null,
  } satisfies SpeechErrorMetrics;
}

function groupMetrics(entries: SpeechEvaluationSample[]): SpeechGroupMetrics {
  return {
    sampleCount: entries.length,
    wer: combine(
      entries.map((entry) => metrics(entry.reference, entry.hypothesis, "word")),
    ),
    cer: combine(
      entries.map((entry) => metrics(entry.reference, entry.hypothesis, "char")),
    ),
  };
}

export function evaluateSpeechSamples(samples: SpeechEvaluationSample[]) {
  const groups = {
    bangla: samples.filter((sample) => sample.group === "bangla"),
    english: samples.filter((sample) => sample.group === "english"),
    mixed: samples.filter((sample) => sample.group === "mixed"),
  };
  return {
    sampleCount: samples.length,
    bangla: groupMetrics(groups.bangla),
    english: groupMetrics(groups.english),
    mixed: groupMetrics(groups.mixed),
    overall: {
      wer: combine(
        samples.map((sample) =>
          metrics(sample.reference, sample.hypothesis, "word"),
        ),
      ),
      cer: combine(
        samples.map((sample) =>
          metrics(sample.reference, sample.hypothesis, "char"),
        ),
      ),
    },
  };
}
