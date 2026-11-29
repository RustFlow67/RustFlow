export type Snapshot = { receivedPerSec: number | null; transmittedPerSec: number | null };
export type PingReport = { rttMs: number | null; jitterMs: number | null; lossPercent: number; medianMs: number | null; p95Ms: number | null; samples: (number | null)[]; error: string | null };
export type Hardware = { cpu: string; gpu: string; ramGb: number; name: string };
export type Install = { rustDir: string; buildId: string | null };
export type Backup = { backupId: string; createdAtUnix: number; cfgCount: number; folderPath: string };
export type PlanEntry = { stage: string; success: boolean; message: string; backupId: string | null; skipped: string[] };
