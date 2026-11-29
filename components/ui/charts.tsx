import { useId } from "react";
import { Localize, translate, useI18n } from "@/lib/i18n";

export interface ChartDatum {
  label: string;
  value: number;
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
}: {
  data: ChartDatum[];
  label: string;
}) {
  const { locale } = useI18n();
  const id = `${useId().replaceAll(":", "")}-data`;
  const width = 600;
  const height = 220;
  const left = 42;
  const right = 12;
  const top = 16;
  const bottom = 42;
  const chartHeight = height - top - bottom;
  const maximum = Math.max(1, ...data.map((point) => point.value));
  const slotWidth = data.length ? (width - left - right) / data.length : 0;
  const barWidth = Math.min(44, slotWidth * 0.56);

  return (
    <Localize>
      <div className="demo-chart">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={translate(label, locale)}
          aria-describedby={id}
          preserveAspectRatio="xMidYMid meet"
        >
        {[0, 0.5, 1].map((step) => {
          const y = top + chartHeight * (1 - step);
          return (
            <g key={step}>
              <line
                x1={left}
                x2={width - right}
                y1={y}
                y2={y}
                className="demo-chart-grid"
              />
              <text className="medical-value" x={left - 8} y={y + 4} textAnchor="end">
                {Math.round(maximum * step)}
              </text>
            </g>
          );
        })}
        {data.map((point, index) => {
          const x = left + index * slotWidth + slotWidth / 2;
          const barHeight = (point.value / maximum) * chartHeight;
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
}: {
  data: ChartDatum[];
  label: string;
}) {
  const { locale } = useI18n();
  const id = `${useId().replaceAll(":", "")}-data`;
  const width = 600;
  const height = 220;
  const left = 42;
  const right = 12;
  const top = 16;
  const bottom = 42;
  const chartHeight = height - top - bottom;
  const minimum = Math.min(0, ...data.map((point) => point.value));
  const maximum = Math.max(minimum + 1, ...data.map((point) => point.value));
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
      <div className="demo-chart">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={translate(label, locale)}
          aria-describedby={id}
          preserveAspectRatio="xMidYMid meet"
        >
        {[0, 0.5, 1].map((step) => {
          const y = top + chartHeight * (1 - step);
          const value = Math.round(minimum + (maximum - minimum) * step);
          return (
            <g key={step}>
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
