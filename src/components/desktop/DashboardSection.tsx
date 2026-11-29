"use client";
import { ArrowRight, Cpu, HardDrive, MemoryStick, Monitor } from 'lucide-react';
import { useLanguage } from '../LanguageProvider';
import DonutChart from './DonutChart';
import { formatGb, formatRate, ramPercent, verdict, type TelemetrySample } from '@/lib/desktop-dashboard';

export type ProcessRow = { pid: number; name: string; cpu: number; memory: number; ioPerSec: number | null };
export type HardwareNames = { cpu: string; gpu: string } | null;

/**
 * Стартовый дашборд: живые кольцевые диаграммы CPU/RAM/диска/GPU, вердикт
 * о необходимости оптимизации и топ процессов. Все значения — из нативной
 * телеметрии; недоступные метрики показываются как «—», а не выдумываются.
 */
export default function DashboardSection({
  telemetry,
  telemetryError,
  hardware,
  processes,
  onGoOptimize,
}: {
  telemetry: TelemetrySample | null;
  telemetryError: string;
  hardware: HardwareNames;
  processes: ProcessRow[];
  onGoOptimize: () => void;
}) {
  const { language } = useLanguage();
  const t = (ru: string, en: string) => (language === 'en' ? en : ru);
  const ram = telemetry ? ramPercent(telemetry) : null;
  const v = telemetry ? verdict(telemetry) : { level: 'unknown' as const, reasons: [] as never[] };
  const verdictText =
    v.level === 'high'
      ? t('Высокая нагрузка: система заметно загружена. Рекомендуется оптимизация перед запуском игры.', 'High load: the system is noticeably busy. Optimization is recommended before launching the game.')
      : v.level === 'attention'
        ? t('Умеренная нагрузка: часть ресурсов занята. Оптимизация может помочь.', 'Moderate load: some resources are busy. Optimization may help.')
        : v.level === 'ok'
          ? t('Нагрузка в норме. Оптимизация не требуется прямо сейчас.', 'Load is normal. Optimization is not needed right now.')
          : t('Телеметрия недоступна: состояние системы неизвестно.', 'Telemetry unavailable: system state is unknown.');
  const reasonText = (reason: 'cpu' | 'ram' | 'disk') =>
    reason === 'cpu'
      ? t('высокая загрузка CPU', 'high CPU load')
      : reason === 'ram'
        ? t('мало свободной RAM', 'low free RAM')
        : t('мало свободного места на диске', 'low free disk space');
  return (
    <div className="section-enter">
      <div className="dashboard-grid">
        <div className="desktop-panel donut-card">
          <p className="desktop-panel-title"><Cpu size={14} /> CPU</p>
          <DonutChart
            value={telemetry?.cpuLoad ?? null}
            label={t('Загрузка', 'Load')}
            detail={hardware?.cpu || t('Модель CPU неизвестна', 'CPU model unknown')}
          />
          <p className="donut-foot">{telemetry?.cpuMHz ? `${Math.round(telemetry.cpuMHz)} MHz` : '—'}</p>
        </div>
        <div className="desktop-panel donut-card">
          <p className="desktop-panel-title"><MemoryStick size={14} /> RAM</p>
          <DonutChart
            value={ram}
            label={t('Занято', 'Used')}
            detail={telemetry?.ramTotalGB ? `${formatGb(telemetry.ramUsedGB)} / ${formatGb(telemetry.ramTotalGB)}` : t('Объём RAM неизвестен', 'RAM size unknown')}
          />
          <p className="donut-foot">{telemetry?.ramUsedGB != null ? `${formatGb(telemetry.ramTotalGB != null ? telemetry.ramTotalGB - telemetry.ramUsedGB : null)} ${t('свободно', 'free')}` : '—'}</p>
        </div>
        <div className="desktop-panel donut-card">
          <p className="desktop-panel-title"><HardDrive size={14} /> {t('Диск', 'Disk')}</p>
          <DonutChart
            value={telemetry?.diskUsedPercent ?? null}
            label={t('Занятость', 'Occupancy')}
            detail={telemetry?.diskTotalGB ? `${formatGb(telemetry.diskTotalGB - (telemetry.diskFreeGB ?? 0))} / ${formatGb(telemetry.diskTotalGB)}` : t('Диск не определён', 'Disk unknown')}
          />
          <p className="donut-foot">↓ {formatRate(telemetry?.diskReadBps)} · ↑ {formatRate(telemetry?.diskWriteBps)}</p>
        </div>
        <div className="desktop-panel donut-card">
          <p className="desktop-panel-title"><Monitor size={14} /> GPU</p>
          <DonutChart
            value={telemetry?.gpuLoadPercent ?? null}
            label={t('Загрузка', 'Load')}
            detail={hardware?.gpu || t('Модель GPU неизвестна', 'GPU model unknown')}
          />
          <p className="donut-foot">{t('Пиковая загрузка движков GPU', 'Peak GPU engine load')}</p>
        </div>
      </div>
      {telemetryError && <div role="status" className="desktop-notice">{telemetryError}</div>}
      <section className="desktop-panel desktop-section verdict-card">
        <p className="desktop-kicker">SHIFT / {t('ВЕРДИКТ', 'VERDICT')}</p>
        <h3>{t('Нужна ли оптимизация?', 'Does your PC need optimization?')}</h3>
        <p className="desktop-muted">{verdictText}</p>
        {v.reasons.length > 0 && (
          <p className="desktop-muted">{t('Причины', 'Reasons')}: {v.reasons.map(reasonText).join(' · ')}</p>
        )}
        <div className="desktop-actions">
          <button className="desktop-primary" onClick={onGoOptimize}>
            {t('Перейти к оптимизации', 'Go to optimization')} <ArrowRight size={15} />
          </button>
        </div>
      </section>
      <section className="desktop-panel desktop-section">
        <p className="desktop-kicker">TOP / CPU</p>
        <h3>{t('Топ процессов по CPU', 'Top processes by CPU')}</h3>
        {processes.length ? (
          <div className="process-list">
            {processes.slice(0, 5).map((row) => (
              <div className="process-row" key={row.pid}>
                <span className="process-name">{row.name}</span>
                <span className="process-cpu">{row.cpu.toFixed(1)}%</span>
                <span className="process-mem">{(row.memory / 1048576).toFixed(0)} MB</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="desktop-muted">{t('Список процессов недоступен.', 'Process list unavailable.')}</p>
        )}
      </section>
    </div>
  );
}
