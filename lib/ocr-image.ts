export function deskewAngle(grey: Uint8ClampedArray, width: number, height: number) {
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 520));
  const points: [number, number][] = [];
  const marginX = Math.round(width * 0.055);
  const marginY = Math.round(height * 0.055);
  for (let y = marginY; y < height - marginY; y += step)
    for (let x = marginX; x < width - marginX; x += step)
      if (grey[y * width + x] < 115) points.push([x - width / 2, y - height / 2]);
  const density = points.length * step * step / (width * height);
  if (points.length < 60 || density > 0.25) return 0;
  const center = Math.ceil(Math.hypot(width, height) / 2 / step);
  const rows = new Uint32Array(2 * center + 2);
  function score(degrees: number) {
    const sin = Math.sin(degrees * Math.PI / 180);
    const cos = Math.cos(degrees * Math.PI / 180);
    rows.fill(0);
    for (const [x, y] of points) rows[center + Math.round((y * cos + x * sin) / step)]++;
    return rows.reduce((energy, count) => energy + count * count, 0);
  }
  const level = score(0);
  let best = level, angle = 0;
  for (let degrees = -15; degrees <= 15; degrees++) {
    if (!degrees) continue;
    const value = score(degrees);
    if (value > best) { best = value; angle = degrees; }
  }
  return Math.abs(angle) >= 2 && best > level * 1.16 ? angle : 0;
}

export function sharpenForOcr(grey: Uint8ClampedArray, width: number, height: number) {
  const output = grey.slice();
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const average = (grey[i - 1] + grey[i + 1] + grey[i - width] + grey[i + width]) / 4;
      const contrast = grey[i] - average;
      output[i] = Math.abs(contrast) <= 14
        ? (grey[i] + average) / 2
        : grey[i] + 0.25 * contrast;
    }
  return output;
}
