import fs from 'fs';
import path from 'path';
import { db } from '../db/connection';
import { env } from '../config/env';

const BACKUP_EXTENSIONS = new Set([
  '.backup',
  '.rsc',
  '.cfg',
  '.conf',
  '.tar',
  '.gz',
  '.zip',
  '.bak',
  '.dat',
  '.sav',
]);

export interface BackupFileInfo {
  fileName: string;
  relativePath: string;
  size: number;
  modifiedAt: string;
}

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function listFilesRecursive(dirPath: string, baseDir: string): BackupFileInfo[] {
  if (!fs.existsSync(dirPath)) return [];

  const results: BackupFileInfo[] = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(fullPath, baseDir));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (BACKUP_EXTENSIONS.has(ext)) {
        const stat = fs.statSync(fullPath);
        results.push({
          fileName: entry.name,
          relativePath: path.relative(baseDir, fullPath).replace(/\\/g, '/'),
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
        });
      }
    }
  }

  return results.sort(
    (a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime()
  );
}

export function resolveCompanyBackupDir(company: {
  slug: string;
  ftp_username?: string | null;
  ftp_directory?: string | null;
}): string {
  // 1. Prefer exact Pure-FTPd directory if present on disk (e.g. /var/pure-ftpd/bjnet)
  if (company.ftp_directory && fs.existsSync(company.ftp_directory)) {
    return company.ftp_directory;
  }
  // 2. Check storagePath/<ftp_username> (matches /var/pure-ftpd/<user> layout)
  if (company.ftp_username) {
    const byFtpUser = path.resolve(env.backup.storagePath, company.ftp_username);
    if (fs.existsSync(byFtpUser)) {
      return byFtpUser;
    }
  }
  // 3. Fallback to storagePath/<slug>
  return path.resolve(env.backup.storagePath, company.slug);
}

export function listCompanyBackupFiles(company: {
  slug: string;
  ftp_username?: string | null;
  ftp_directory?: string | null;
}): BackupFileInfo[] {
  const dir = resolveCompanyBackupDir(company);
  return listFilesRecursive(dir, dir);
}

export function resolveSafeBackupFilePath(
  company: { slug: string; ftp_username?: string | null; ftp_directory?: string | null },
  relativeFilePath: string
): string | null {
  const baseDir = path.resolve(resolveCompanyBackupDir(company));
  const target = path.resolve(baseDir, relativeFilePath);
  if (!target.startsWith(baseDir + path.sep) && target !== baseDir) {
    return null;
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return null;
  }
  return target;
}

export function findLatestBackupFilesForDevice(
  company: { slug: string; ftp_username?: string | null; ftp_directory?: string | null },
  device: { name: string; ip_address: string; last_backup_file?: string | null }
): Array<BackupFileInfo & { fullPath: string }> {
  const files = listCompanyBackupFiles(company);
  const deviceNameNorm = normalizeToken(device.name);
  const ipNorm = normalizeToken(device.ip_address);
  const ipDashes = device.ip_address.replace(/\./g, '-').toLowerCase();

  let matching = files.filter((file) => {
    const lower = file.relativePath.toLowerCase();
    const norm = normalizeToken(file.relativePath);
    return (
      (deviceNameNorm.length >= 3 && norm.includes(deviceNameNorm)) ||
      (ipNorm.length >= 4 && norm.includes(ipNorm)) ||
      lower.includes(ipDashes) ||
      lower.includes(device.ip_address.toLowerCase())
    );
  });

  if (matching.length === 0 && device.last_backup_file) {
    const exact = files.find((f) => f.relativePath === device.last_backup_file);
    if (exact) matching = [exact];
  }

  if (matching.length === 0) return [];

  // Grab the newest file + any sibling files from the same backup run (within 5 minutes, e.g. .backup + .rsc)
  const newestTime = new Date(matching[0].modifiedAt).getTime();
  const WINDOW_MS = 5 * 60 * 1000;

  const latestBatch = matching.filter(
    (f) => Math.abs(newestTime - new Date(f.modifiedAt).getTime()) <= WINDOW_MS
  );

  const resolved: Array<BackupFileInfo & { fullPath: string }> = [];
  for (const item of latestBatch) {
    const fullPath = resolveSafeBackupFilePath(company, item.relativePath);
    if (fullPath) {
      resolved.push({ ...item, fullPath });
    }
  }
  return resolved;
}

export async function scanBackups(companyId?: number): Promise<{
  scannedCompanies: number;
  scannedDevices: number;
  updatedDevices: number;
  filesFound: number;
}> {
  const companiesQuery = db('companies');
  if (companyId) {
    companiesQuery.where({ id: companyId });
  }
  const companies = await companiesQuery;

  let scannedDevices = 0;
  let updatedDevices = 0;
  let filesFound = 0;

  for (const company of companies) {
    const files = listCompanyBackupFiles(company);
    filesFound += files.length;

    const devices = await db('devices').where({ company_id: company.id });
    scannedDevices += devices.length;

    for (const device of devices) {
      if (files.length === 0) continue;

      const deviceNameNorm = normalizeToken(device.name);
      const ipNorm = normalizeToken(device.ip_address);
      const ipDashes = device.ip_address.replace(/\./g, '-').toLowerCase();

      const matching = files.filter((file) => {
        const lower = file.relativePath.toLowerCase();
        const norm = normalizeToken(file.relativePath);
        return (
          (deviceNameNorm.length >= 3 && norm.includes(deviceNameNorm)) ||
          (ipNorm.length >= 4 && norm.includes(ipNorm)) ||
          lower.includes(ipDashes) ||
          lower.includes(device.ip_address.toLowerCase())
        );
      });

      const latest = matching[0];
      if (!latest) continue;

      const currentTs = device.last_backup_at
        ? new Date(device.last_backup_at).getTime()
        : 0;
      const latestTs = new Date(latest.modifiedAt).getTime();

      if (latestTs > currentTs || device.last_backup_file !== latest.relativePath) {
        await db('devices')
          .where({ id: device.id })
          .update({
            last_backup_at: latest.modifiedAt,
            last_backup_file: latest.relativePath,
            last_backup_size: latest.size,
            updated_at: db.fn.now(),
          });
        updatedDevices++;
      }
    }
  }

  return {
    scannedCompanies: companies.length,
    scannedDevices,
    updatedDevices,
    filesFound,
  };
}
