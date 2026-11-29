import { useEffect, useId, useRef, useState } from "react";
import { Localize, translate, useI18n } from "@/lib/i18n";

export interface ChartDatum {
  label: string;
  value: number;
}

function useChartWidth() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const nextWidth = Math.round(entries[0]?.contentRect.width ?? 0);
      if (nextWidth > 0) setWidth(nextWidth);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  return { containerRef, width };
}

function ChartDataTable({
  data,
  id,
}: {
  data: ChartDatum[];
  id: string;
}) {
  return (
    <Localize>
      <table className="demo-visually-hidden" id={id}>
        <caption>Chart data</caption>
        <thead>
          <tr>
            <th scope="col">Label</th>
            <th scope="col">Value</th>
          </tr>
        </thead>
        <tbody>
          {data.map((point, index) => (
            <tr key={`${point.label}-${index}`}>
              <th scope="row">{point.label}</th>
              <td className="medical-value">{point.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Localize>
  );
}

export function BarChart({
  data,
  label,
  yDomain,
  yTicks,
}: {
  data: ChartDatum[];
  label: string;
  yDomain?: [number, number];
  yTicks?: number[];
}) {
  const { locale } = useI18n();
  const id = `${useId().replaceAll(":", "")}-data`;
  const { containerRef, width } = useChartWidth();
  const height = 220;
  const left = 50;
  const right = 48;
  const top = 16;
  const bottom = 42;
  const chartHeight = height - top - bottom;
  const [minimum, maximum] = yDomain ?? [
    0,
    Math.max(1, ...data.map((point) => point.value)),
  ];
  const ticks =
    yTicks ?? [minimum, (minimum + maximum) / 2, maximum].map(Math.round);
  const slotWidth = data.length ? (width - left - right) / data.length : 0;
  const barWidth = Math.min(44, slotWidth * 0.56);
  const yFor = (value: number) =>
    top + chartHeight - ((value - minimum) / (maximum - minimum)) * chartHeight;

  return (
    <Localize>
      <div className="demo-chart" ref={containerRef}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={translate(label, locale)}
          aria-describedby={id}
          preserveAspectRatio="xMidYMid meet"
        >
        {ticks.map((value) => {
          const y = yFor(value);
          return (
            <g key={value}>
              <line
                x1={left}
                x2={width - right}
                y1={y}
                y2={y}
                className="demo-chart-grid"
              />
              <text className="medical-value" x={left - 8} y={y + 4} textAnchor="end">
                {value}
              </text>
            </g>
          );
        })}
        {data.map((point, index) => {
          const x = left + index * slotWidth + slotWidth / 2;
          const barHeight = ((point.value - minimum) / (maximum - minimum)) * chartHeight;
          return (
            <g key={`${point.label}-${index}`}>
              <rect
                x={x - barWidth / 2}
                y={top + chartHeight - barHeight}
                width={barWidth}
                height={barHeight}
                rx="7"
                className="demo-chart-bar"
              />
              <text x={x} y={height - 13} textAnchor="middle">
                {translate(point.label, locale)}
              </text>
            </g>
          );
        })}
        </svg>
        <ChartDataTable data={data} id={id} />
      </div>
    </Localize>
  );
}

export function LineChart({
  data,
  label,
  yDomain,
  yTicks,
}: {
  data: ChartDatum[];
  label: string;
  yDomain?: [number, number];
  yTicks?: number[];
}) {
  const { locale } = useI18n();
  const id = `${useId().replaceAll(":", "")}-data`;
  const { containerRef, width } = useChartWidth();
  const height = 220;
  const left = 50;
  const right = 48;
  const top = 16;
  const bottom = 42;
  const chartHeight = height - top - bottom;
  const minimumValue = Math.min(0, ...data.map((point) => point.value));
  const maximumValue = Math.max(minimumValue + 1, ...data.map((point) => point.value));
  const [minimum, maximum] = yDomain ?? [minimumValue, maximumValue];
  const ticks =
    yTicks ?? [minimum, (minimum + maximum) / 2, maximum].map(Math.round);
  const slotWidth =
    data.length > 1 ? (width - left - right) / (data.length - 1) : 0;
  const xFor = (index: number) =>
    data.length === 1
      ? (width - left - right) / 2 + left
      : left + index * slotWidth;
  const yFor = (value: number) =>
    top + chartHeight - ((value - minimum) / (maximum - minimum)) * chartHeight;
  const points = data
    .map((point, index) => `${xFor(index)},${yFor(point.value)}`)
    .join(" ");

  return (
    <Localize>
      <div className="demo-chart" ref={containerRef}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={translate(label, locale)}
          aria-describedby={id}
          preserveAspectRatio="xMidYMid meet"
        >
        {ticks.map((value) => {
          const y = yFor(value);
          return (
            <g key={value}>
              <line
                x1={left}
                x2={width - right}
                y1={y}
                y2={y}
                className="demo-chart-grid"
              />
              <text className="medical-value" x={left - 8} y={y + 4} textAnchor="end">
                {value}
              </text>
            </g>
          );
        })}
        {data.length > 1 && <polyline points={points} className="demo-chart-line" />}
        {data.map((point, index) => (
          <g key={`${point.label}-${index}`}>
            <circle
              cx={xFor(index)}
              cy={yFor(point.value)}
              r="4.5"
              className="demo-chart-point"
            />
            <text x={xFor(index)} y={height - 13} textAnchor="middle">
              {translate(point.label, locale)}
            </text>
          </g>
        ))}
        </svg>
        <ChartDataTable data={data} id={id} />
      </div>
    </Localize>
  );
}
