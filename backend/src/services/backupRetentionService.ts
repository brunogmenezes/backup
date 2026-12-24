import fs from 'fs';
import path from 'path';
import { db } from '../db/connection';
import {
  BackupFileInfo,
  listCompanyBackupFiles,
  resolveSafeBackupFilePath,
} from './backupScannerService';

export interface BackupRetentionConfig {
  enabled: boolean;
  retentionDays: number;
  lastRunAt: string | null;
  lastDeletedCount: number;
  lastFreedBytes: number;
  lastProtectedCount: number;
}

export interface CleanupPlanItem {
  companyId: number;
  companyName: string;
  equipmentKey: string;
  fileName: string;
  relativePath: string;
  fullPath: string;
  size: number;
  modifiedAt: string;
  dayKey: string;
}

export interface BackupCleanupSummary {
  dryRun: boolean;
  retentionDays: number;
  scannedFiles: number;
  equipmentGroups: number;
  protectedCount: number;
  deletedCount: number;
  freedBytes: number;
  sampleFiles: Array<{
    companyName: string;
    fileName: string;
    size: number;
    modifiedAt: string;
  }>;
  errors: string[];
}

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Extracts a stable equipment identifier from a backup filename when it doesn't
 * match a registered device (handles MikroTik `<name>_<ip>_<date>.rsc/.backup`
 * and Huawei `YYYY-MM-DD.HH-MM-SS.<NAME>.zip` patterns).
 */
export function extractEquipmentKeyFromFilename(fileName: string): string {
  let base = fileName.trim().toLowerCase();
  // Remove common backup extensions (including double extensions like .tar.gz)
  base = base.replace(/\.(tar\.gz|backup|rsc|zip|cfg|conf|bak|gz|tar)$/i, '');
  // Strip leading Huawei-style timestamps: 2026-11-27.12-26-27. or 2026-11-27_12-26-27_
  base = base.replace(/^\d{4}[-_.]\d{2}[-_.]\d{2}(?:[._-]\d{2}[-_.]\d{2}[-_.]\d{2})?[._-]+/, '');
  // Strip trailing MikroTik dates: _dec-22-2026, _2026-12-23, -20261223
  base = base.replace(/[._-](?:[a-z]{3}[-_]\d{1,2}[-_]\d{4}|\d{4}[-_]\d{2}[-_]\d{2}|\d{8})$/i, '');
  base = base.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return base || fileName.toLowerCase();
}

export function toLocalDayKey(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate.slice(0, 10);
  // Format YYYY-MM-DD in America/Sao_Paulo timezone so files from the same local day stay grouped
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback to UTC date
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Pure decision function (easily unit-testable!):
 * Given all backup files for a single equipment, decides which files to keep and which to delete.
 *
 * HARD RULE: ALWAYS keeps ALL files from the equipment's most recent day (e.g. .backup + .rsc pair
 * from the same day, or single .zip), regardless of how old that day is!
 */
export function evaluateEquipmentRetention<
  T extends { fileName: string; modifiedAt: string; size: number }
>(
  files: T[],
  retentionDays: number,
  nowMs = Date.now()
): { keep: T[]; remove: T[] } {
  if (files.length === 0) return { keep: [], remove: [] };

  const sorted = [...files].sort(
    (a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime()
  );

  const newestDayKey = toLocalDayKey(sorted[0].modifiedAt);
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 24 * 60 * 60 * 1000;

  const keep: T[] = [];
  const remove: T[] = [];

  for (const file of sorted) {
    const dayKey = toLocalDayKey(file.modifiedAt);
    const fileTs = new Date(file.modifiedAt).getTime();

    // Rule 1: Always protect the entire latest day's backup set for this equipment
    if (dayKey === newestDayKey) {
      keep.push(file);
      continue;
    }

    // Rule 2: Keep any file newer than retentionDays
    if (Number.isNaN(fileTs) || fileTs >= cutoffMs) {
      keep.push(file);
      continue;
    }

    // Older than retentionDays AND not from the newest day -> eligible for removal
    remove.push(file);
  }

  return { keep, remove };
}

export async function getBackupRetentionConfig(): Promise<BackupRetentionConfig> {
  const row = await db('backup_retention_config').orderBy('id', 'asc').first();
  if (!row) {
    return {
      enabled: false,
      retentionDays: 30,
      lastRunAt: null,
      lastDeletedCount: 0,
      lastFreedBytes: 0,
      lastProtectedCount: 0,
    };
  }
  return {
    enabled: Boolean(row.enabled),
    retentionDays: Number(row.retention_days || 30),
    lastRunAt: row.last_run_at ? String(row.last_run_at) : null,
    lastDeletedCount: Number(row.last_deleted_count || 0),
    lastFreedBytes: Number(row.last_freed_bytes || 0),
    lastProtectedCount: Number(row.last_protected_count || 0),
  };
}

export async function saveBackupRetentionConfig(input: {
  enabled?: boolean;
  retentionDays?: number;
}): Promise<BackupRetentionConfig> {
  const current = await getBackupRetentionConfig();
  const nextEnabled =
    input.enabled !== undefined ? Boolean(input.enabled) : current.enabled;
  const nextDays =
    input.retentionDays !== undefined
      ? Math.max(1, Math.min(3650, Math.floor(Number(input.retentionDays) || 30)))
      : current.retentionDays;

  const existing = await db('backup_retention_config').orderBy('id', 'asc').first();
  if (existing) {
    await db('backup_retention_config')
      .where({ id: existing.id })
      .update({
        enabled: nextEnabled,
        retention_days: nextDays,
        updated_at: db.fn.now(),
      });
  } else {
    await db('backup_retention_config').insert({
      enabled: nextEnabled,
      retention_days: nextDays,
      updated_at: db.fn.now(),
    });
  }

  return getBackupRetentionConfig();
}

function resolveEquipmentKey(
  file: BackupFileInfo,
  devices: Array<{ id: number; name: string; ip_address: string }>
): string {
  const lower = file.fileName.toLowerCase();
  const norm = normalizeToken(file.fileName);

  for (const d of devices) {
    const devNorm = normalizeToken(d.name);
    const ipNorm = normalizeToken(d.ip_address);
    const ipDashes = d.ip_address.replace(/\./g, '-').toLowerCase();

    if (
      (devNorm.length >= 3 && norm.includes(devNorm)) ||
      (ipNorm.length >= 4 && norm.includes(ipNorm)) ||
      lower.includes(ipDashes) ||
      lower.includes(d.ip_address.toLowerCase())
    ) {
      return `device:${d.id}`;
    }
  }

  return `file:${extractEquipmentKeyFromFilename(file.fileName)}`;
}

export async function runBackupRetentionCleanup(options?: {
  dryRun?: boolean;
  retentionDaysOverride?: number;
  scheduled?: boolean;
}): Promise<BackupCleanupSummary> {
  const cfg = await getBackupRetentionConfig();
  const dryRun = Boolean(options?.dryRun);
  const retentionDays = Math.max(
    1,
    Math.min(3650, Number(options?.retentionDaysOverride || cfg.retentionDays || 30))
  );

  // If invoked by automatic scheduler and disabled, do nothing
  if (options?.scheduled && !cfg.enabled) {
    return {
      dryRun: false,
      retentionDays,
      scannedFiles: 0,
      equipmentGroups: 0,
      protectedCount: 0,
      deletedCount: 0,
      freedBytes: 0,
      sampleFiles: [],
      errors: [],
    };
  }

  const companies = await db('companies').orderBy('name', 'asc');
  const nowMs = Date.now();

  let scannedFiles = 0;
  let equipmentGroups = 0;
  let protectedCount = 0;
  const toDelete: CleanupPlanItem[] = [];
  const errors: string[] = [];

  for (const company of companies) {
    const files = listCompanyBackupFiles(company);
    if (files.length === 0) continue;

    scannedFiles += files.length;
    const devices = await db('devices')
      .where({ company_id: company.id })
      .select('id', 'name', 'ip_address');

    // Group files by equipment inside this company
    const groups = new Map<string, BackupFileInfo[]>();
    for (const f of files) {
      const key = resolveEquipmentKey(f, devices);
      const list = groups.get(key) || [];
      list.push(f);
      groups.set(key, list);
    }

    equipmentGroups += groups.size;

    for (const [equipmentKey, eqFiles] of groups.entries()) {
      const { keep, remove } = evaluateEquipmentRetention(
        eqFiles,
        retentionDays,
        nowMs
      );
      protectedCount += keep.length;

      for (const rem of remove) {
        const fullPath = resolveSafeBackupFilePath(company, rem.relativePath);
        if (!fullPath) continue;
        toDelete.push({
          companyId: Number(company.id),
          companyName: String(company.name),
          equipmentKey,
          fileName: rem.fileName,
          relativePath: rem.relativePath,
          fullPath,
          size: rem.size,
          modifiedAt: rem.modifiedAt,
          dayKey: toLocalDayKey(rem.modifiedAt),
        });
      }
    }
  }

  let deletedCount = 0;
  let freedBytes = 0;

  if (dryRun) {
    deletedCount = toDelete.length;
    freedBytes = toDelete.reduce((acc, f) => acc + f.size, 0);
  } else {
    for (const item of toDelete) {
      try {
        fs.unlinkSync(item.fullPath);
        deletedCount++;
        freedBytes += item.size;
      } catch (err) {
        errors.push(`${item.companyName}/${item.fileName}: ${(err as Error).message}`);
      }
    }

    // Record last run stats in DB
    const existing = await db('backup_retention_config').orderBy('id', 'asc').first();
    const runMeta = {
      last_run_at: new Date().toISOString(),
      last_deleted_count: deletedCount,
      last_freed_bytes: freedBytes,
      last_protected_count: protectedCount,
      updated_at: db.fn.now(),
    };
    if (existing) {
      await db('backup_retention_config').where({ id: existing.id }).update(runMeta);
    } else {
      await db('backup_retention_config').insert({
        enabled: cfg.enabled,
        retention_days: retentionDays,
        ...runMeta,
      });
    }
  }

  return {
    dryRun,
    retentionDays,
    scannedFiles,
    equipmentGroups,
    protectedCount,
    deletedCount,
    freedBytes,
    sampleFiles: toDelete.slice(0, 25).map((f) => ({
      companyName: f.companyName,
      fileName: f.fileName,
      size: f.size,
      modifiedAt: f.modifiedAt,
    })),
    errors,
  };
}
