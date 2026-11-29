"use client";
import { donutGeometry, loadLevel } from "@/lib/desktop-dashboard";

/**
 * Кольцевая диаграмма нагрузки. Значение null честно показывает пустое кольцо
 * и прочерк — данные не подменяются. Дуга анимируется через CSS-переход.
 */
export default function DonutChart({
  value,
  label,
  detail,
  size = 132,
  stroke = 10,
}: {
  value: number | null;
  label: string;
  detail?: string;
  size?: number;
  stroke?: number;
}) {
  const { radius, circumference, offset } = donutGeometry(value ?? 0, size, stroke);
  const level = loadLevel(value);
  const center = value == null ? '—' : `${Math.round(value)}%`;
  return (
    <div className="donut-wrap" role="img" aria-label={`${label}: ${center}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#ffffff1a" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={level === 'high' ? '#ffffff' : '#d9d9d9'}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="donut-arc"
        />
      </svg>
      <div className="donut-center">
        <strong>{center}</strong>
        <span>{label}</span>
      </div>
      {detail && <p className="donut-detail">{detail}</p>}
    </div>
  );
}
