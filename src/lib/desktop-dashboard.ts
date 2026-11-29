/**
 * Чистые помощники дашборда SHIFT: геометрия донат-диаграмм, пороги нагрузки
 * и форматирование. Без React и IPC — покрываются unit-тестами в Playwright.
 */

/** Снимок телеметрии из команды `read_telemetry` (поля camelCase). */
export type TelemetrySample = {
  cpuLoad: number | null;
  cpuMHz: number | null;
  ramUsedGB: number | null;
  ramTotalGB: number | null;
  diskUsedPercent: number | null;
  diskTotalGB: number | null;
  diskFreeGB: number | null;
  diskReadBps: number | null;
  diskWriteBps: number | null;
  gpuLoadPercent: number | null;
};

export type LoadLevel = 'unknown' | 'low' | 'normal' | 'high';
export type VerdictLevel = 'unknown' | 'ok' | 'attention' | 'high';
export type VerdictReason = 'cpu' | 'ram' | 'disk';

export function clampPercent(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, value));
}

/** Геометрия SVG-кольца: длина окружности и смещение дуги для значения 0..100. */
export function donutGeometry(value: number, size = 132, stroke = 10) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(100, Math.max(0, value));
  return { radius, circumference, offset: circumference * (1 - clamped / 100) };
}

/** Пороговая классификация одной метрики. */
export function loadLevel(value: number | null | undefined): LoadLevel {
  const clamped = clampPercent(value);
  if (clamped == null) return 'unknown';
  if (clamped >= 85) return 'high';
  if (clamped >= 50) return 'normal';
  return 'low';
}

/** Доля занятой RAM в процентах (null, если данные недоступны). */
export function ramPercent(sample: TelemetrySample): number | null {
  if (sample.ramUsedGB == null || sample.ramTotalGB == null || sample.ramTotalGB <= 0) return null;
  return clampPercent((sample.ramUsedGB / sample.ramTotalGB) * 100);
}

/**
 * Вердикт «нужна ли оптимизация»: честные пороги по CPU/RAM/свободному месту диска.
 * Заполненный диск сам по себе не «высокая нагрузка», но почти пустой — повод для очистки.
 */
export function verdict(sample: TelemetrySample): { level: VerdictLevel; reasons: VerdictReason[] } {
  const cpu = clampPercent(sample.cpuLoad);
  const ram = ramPercent(sample);
  const diskUsed = clampPercent(sample.diskUsedPercent);
  const reasons: VerdictReason[] = [];
  if (cpu != null && cpu >= 60) reasons.push('cpu');
  if (ram != null && ram >= 75) reasons.push('ram');
  if (diskUsed != null && diskUsed >= 90) reasons.push('disk');
  if (cpu == null && ram == null && diskUsed == null) return { level: 'unknown', reasons };
  if ((cpu != null && cpu >= 85) || (ram != null && ram >= 90) || (diskUsed != null && diskUsed >= 95)) {
    return { level: 'high', reasons };
  }
  if (reasons.length > 0) return { level: 'attention', reasons };
  return { level: 'ok', reasons };
}

/** Скорость в байт/с → «1.23 MB/s» (null → «—»). */
export function formatRate(bps: number | null | undefined): string {
  if (bps == null || !Number.isFinite(bps) || bps < 0) return '—';
  if (bps >= 1048576) return `${(bps / 1048576).toFixed(2)} MB/s`;
  if (bps >= 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${Math.round(bps)} B/s`;
}

/** Гигабайты → «12.3 GB» (null → «—»). */
export function formatGb(gb: number | null | undefined): string {
  if (gb == null || !Number.isFinite(gb) || gb < 0) return '—';
  return `${gb.toFixed(1)} GB`;
}

/** Байты → человекочитаемый размер для отчётов очистки. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GB`;
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}
