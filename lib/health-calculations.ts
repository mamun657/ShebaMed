export function calculateBmi(heightCm?: number | null, weightKg?: number | null) {
  if (
    typeof heightCm !== "number" ||
    typeof weightKg !== "number" ||
    !Number.isFinite(heightCm) ||
    !Number.isFinite(weightKg) ||
    heightCm <= 0 ||
    weightKg <= 0
  )
    return null;
  const bmi = weightKg / ((heightCm / 100) ** 2);
  return Number.isFinite(bmi) ? bmi : null;
}

export function calculateWeightChange(
  weights: { date: string; weightKg: number; measuredAt: Date }[],
) {
  const byDate = new Map<string, { date: string; weightKg: number; measuredAt: Date }>();
  for (const item of [...weights].sort((a, b) => a.measuredAt.getTime() - b.measuredAt.getTime()))
    byDate.set(item.date, item);
  const entries = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  if (entries.length < 2) return null;
  return {
    kilograms: entries[entries.length - 1].weightKg - entries[0].weightKg,
    from: entries[0].date,
    to: entries[entries.length - 1].date,
  };
}
