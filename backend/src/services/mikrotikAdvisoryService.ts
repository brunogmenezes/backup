import https from 'https';
import { db } from '../db/connection';

export const MIKROTIK_RSS_URL = 'https://cdn.mikrotik.com/routeros/latest-stable.rss';
export const MIKROTIK_CHANGELOGS_URL =
  'https://mikrotik.com/download/changelogs?channelFilter=stable';
const MIKROTIK_NEWEST_V7_URL = 'https://upgrade.mikrotik.com/routeros/NEWESTa7.stable';
const MIKROTIK_NEWEST_V6_URL = 'https://upgrade.mikrotik.com/routeros/NEWESTa6.stable';

export interface ChangelogFixItem {
  module: string;
  text: string;
  cves: string[];
  introducedIn: string | null;
  category: 'security' | 'critical' | 'network' | 'other';
}

export interface DeviceAdvisoryFix {
  fixedIn: string;
  releaseDate: string | null;
  module: string;
  text: string;
  cves: string[];
  introducedIn: string | null;
  category: 'security' | 'critical' | 'network' | 'other';
}

export interface EnrichedCveItem {
  cve: string;
  fixedIn: string;
  releaseDate: string | null;
  summary: string;
  title: string | null;
  description: string | null;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';
  cvssScore: number | null;
  cvssVector: string | null;
  cwe: string | null;
  assigner: string | null;
  publishedAt: string | null;
}

export interface DeviceFirmwareAdvisory {
  deviceId: number;
  companyId: number;
  companyName: string;
  deviceName: string;
  ipAddress: string;
  model: string;
  brand: string;
  installedVersionRaw: string;
  installedVersion: string | null;
  majorBranch: number | null;
  latestBranchVersion: string | null;
  latestBranchDate: string | null;
  latestV7Version: string | null;
  status: 'up_to_date' | 'outdated' | 'vulnerable' | 'unknown';
  isLegacyV6: boolean;
  versionsBehind: number;
  cves: EnrichedCveItem[];
  securityFixCount: number;
  criticalFixCount: number;
  networkFixCount: number;
  totalFixesPending: number;
  securityFixes?: DeviceAdvisoryFix[];
  criticalFixes?: DeviceAdvisoryFix[];
  networkFixes?: DeviceAdvisoryFix[];
  missingReleases?: Array<{
    version: string;
    releaseDate: string | null;
    cves: string[];
    securityFixes: ChangelogFixItem[];
    criticalFixes: ChangelogFixItem[];
    allFixesCount: number;
  }>;
}

export interface MikrotikSyncState {
  latestV7Version: string | null;
  latestV7Date: string | null;
  latestV6Version: string | null;
  latestV6Date: string | null;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  lastSyncError: string | null;
  rssUrl: string;
  changelogsUrl: string;
}

function httpGetText(url: string, timeoutMs = 12000): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        timeout: timeoutMs,
        headers: {
          'User-Agent': 'NetSolutions-RouterOS-Advisor/1.0',
          Accept: 'text/html,application/rss+xml,text/plain,*/*',
        },
      },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          res.resume();
          const nextUrl = res.headers.location.startsWith('http')
            ? res.headers.location
            : new URL(res.headers.location, url).toString();
          httpGetText(nextUrl, timeoutMs).then(resolve).catch(reject);
          return;
        }
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode || 0} ao acessar ${url}`));
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Timeout ao acessar ${url}`));
    });
    req.on('error', reject);
  });
}

/**
 * Extracts a clean numeric RouterOS version like "7.16.2" or "6.49.6" from strings
 * like "7.16.2 (stable)", "6.48.6 (long-term)", "v7.24", etc.
 */
export function extractRouterOsVersion(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = String(raw).match(/\b([67]\.\d+(?:\.\d+)?)\b/);
  return m ? m[1] : null;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

function getMajorBranch(ver: string): number {
  return parseInt(ver.split('.')[0], 10) || 7;
}

const SECURITY_KEYWORDS =
  /\b(cve-\d{4}-\d+|security|vulnerabilit\w*|exploit|privilege|escalat\w*|authenticat\w*|unauthorized|bypass|injection|xss|csrf|brute|failed login|buffer overflow|heap overflow|stack overflow|use-after-free|denial of service|dos attack|certificate validation|signature verification|weak cipher|man-in-the-middle|mitm|ssh.*key|winbox.*auth|remote code|memory corruption)\b/i;

const CRITICAL_KEYWORDS =
  /\b(crash\w*|kernel panic|memory leak|reboot\w*|bootloop|freeze\w*|hang\w*|lockup|deadlock|corrupt\w*|segfault|infinite loop|watchdog|high cpu|cpu usage|100% cpu|fail\w* to boot|configuration loss|not surviving a reboot|oom|out of memory)\b/i;

const NETWORK_MODULES = new Set([
  'bgp',
  'ospf',
  'mpls',
  'vpls',
  'routing',
  'route',
  'gre',
  'ipsec',
  'wireguard',
  'ovpn',
  'l2tp',
  'ppp',
  'pppoe',
  'firewall',
  'nat',
  'bridge',
  'switch',
  'vlan',
  'ethernet',
  'sfp',
  'ssh',
  'snmp',
  'winbox',
  'dns',
  'dhcp',
  'vrrp',
  'bfd',
  'isis',
  'radius',
  'user',
  'system',
]);

export function parseChangelogEntries(changelogRaw: string): {
  releaseDate: string | null;
  cves: string[];
  securityFixes: ChangelogFixItem[];
  criticalFixes: ChangelogFixItem[];
  allFixesCount: number;
} {
  if (!changelogRaw || !changelogRaw.trim()) {
    return {
      releaseDate: null,
      cves: [],
      securityFixes: [],
      criticalFixes: [],
      allFixesCount: 0,
    };
  }

  // Extract date from header: "What's new in 7.25.3 (2026-12-07):"
  let releaseDate: string | null = null;
  const headerMatch = changelogRaw.match(/What's new in\s+[0-9.]+\s*\(([^)]+)\)/i);
  if (headerMatch) {
    const rawDate = headerMatch[1].trim();
    const isoMatch = rawDate.match(/^(\d{4}-\d{2}-\d{2})/);
    if (isoMatch) {
      releaseDate = isoMatch[1];
    } else {
      const parsed = new Date(rawDate);
      if (!Number.isNaN(parsed.getTime())) {
        releaseDate = parsed.toISOString().slice(0, 10);
      } else {
        releaseDate = rawDate.slice(0, 20);
      }
    }
  }

  // Normalize HTML <br> tags (when coming from RSS content:encoded)
  const plain = changelogRaw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'");

  const lines = plain
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('*)'));

  const cveSet = new Set<string>();
  const securityFixes: ChangelogFixItem[] = [];
  const criticalFixes: ChangelogFixItem[] = [];
  let allFixesCount = 0;

  for (const rawLine of lines) {
    const body = rawLine.replace(/^\*\)\s*/, '').replace(/;\s*$/, '').trim();
    const dashIdx = body.indexOf(' - ');
    const module = dashIdx > 0 ? body.slice(0, dashIdx).trim().toLowerCase() : 'system';
    const text = dashIdx > 0 ? body.slice(dashIdx + 3).trim() : body;

    const lineCves = [...text.matchAll(/CVE-\d{4}-\d+/gi)].map((m) => m[0].toUpperCase());
    for (const c of lineCves) cveSet.add(c);

    const introMatch = text.match(/\(introduced in v?([67]\.\d+(?:\.\d+)?)\)/i);
    const introducedIn = introMatch ? introMatch[1] : null;

    const isFix =
      /\b(fix|fixed|fixes|resolve|resolved|prevent|improve security|security|stability|restore|crash|leak)\b/i.test(
        text
      ) || lineCves.length > 0;

    if (isFix) allFixesCount++;

    if (lineCves.length > 0 || SECURITY_KEYWORDS.test(text)) {
      securityFixes.push({
        module,
        text,
        cves: lineCves,
        introducedIn,
        category: 'security',
      });
    } else if (CRITICAL_KEYWORDS.test(text)) {
      criticalFixes.push({
        module,
        text,
        cves: [],
        introducedIn,
        category: 'critical',
      });
    } else if (isFix && NETWORK_MODULES.has(module)) {
      criticalFixes.push({
        module,
        text,
        cves: [],
        introducedIn,
        category: 'network',
      });
    }
  }

  return {
    releaseDate,
    cves: [...cveSet],
    securityFixes,
    criticalFixes,
    allFixesCount,
  };
}

function parseRssFeed(xml: string): Array<{
  version: string;
  releaseDate: string | null;
  changelogRaw: string;
}> {
  const items: Array<{ version: string; releaseDate: string | null; changelogRaw: string }> = [];
  const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);
  for (const match of itemMatches) {
    const block = match[1];
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const version = extractRouterOsVersion(titleMatch?.[1] || '');
    if (!version) continue;

    const cdataMatch = block.match(
      /<content:encoded>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/content:encoded>/i
    );
    const rawContent = (cdataMatch?.[1] || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .trim();

    let releaseDate: string | null = null;
    const pubDateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    if (pubDateMatch) {
      const d = new Date(pubDateMatch[1].trim());
      if (!Number.isNaN(d.getTime())) {
        releaseDate = d.toISOString().slice(0, 10);
      }
    }

    items.push({ version, releaseDate, changelogRaw: rawContent });
  }
  return items;
}

function parseChangelogsPageList(html: string): Array<{
  version: string;
  releaseDate: string | null;
}> {
  const list: Array<{ version: string; releaseDate: string | null }> = [];
  const seen = new Set<string>();
  const regex = /data-changelog-version="([67]\.\d+(?:\.\d+)?)"/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(html)) !== null) {
    const version = match[1];
    if (seen.has(version)) continue;
    seen.add(version);

    const snippet = html.slice(match.index, match.index + 1800);
    const dateMatch = snippet.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    list.push({
      version,
      releaseDate: dateMatch ? dateMatch[1] : null,
    });
  }

  return list;
}

async function upsertReleaseRecord(params: {
  version: string;
  releaseDate: string | null;
  changelogRaw: string;
}): Promise<void> {
  const parsed = parseChangelogEntries(params.changelogRaw);
  const finalDate = params.releaseDate || parsed.releaseDate;
  const nowIso = new Date().toISOString();

  const payload = {
    version: params.version,
    major_branch: getMajorBranch(params.version),
    channel: 'stable',
    release_date: finalDate,
    changelog_raw: params.changelogRaw,
    cves_json: JSON.stringify(parsed.cves),
    security_fixes_json: JSON.stringify(parsed.securityFixes),
    critical_fixes_json: JSON.stringify(parsed.criticalFixes),
    all_fixes_count: parsed.allFixesCount,
    fetched_at: nowIso,
  };

  const existing = await db('mikrotik_releases')
    .where({ version: params.version })
    .first();

  if (existing) {
    await db('mikrotik_releases').where({ id: existing.id }).update(payload);
  } else {
    await db('mikrotik_releases').insert(payload);
  }
}

interface CveDetailRow {
  cveId: string;
  title: string | null;
  description: string | null;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';
  cvssScore: number | null;
  cvssVector: string | null;
  cwe: string | null;
  assigner: string | null;
  publishedAt: string | null;
}

function normalizeSeverity(raw: string | null | undefined, score: number | null): CveDetailRow['severity'] {
  const up = String(raw || '').toUpperCase();
  if (up === 'CRITICAL' || up === 'HIGH' || up === 'MEDIUM' || up === 'LOW') {
    return up;
  }
  if (score !== null) {
    if (score >= 9.0) return 'CRITICAL';
    if (score >= 7.0) return 'HIGH';
    if (score >= 4.0) return 'MEDIUM';
    if (score > 0) return 'LOW';
  }
  return 'UNKNOWN';
}

function extractCvssFromMetrics(metrics: unknown): {
  score: number | null;
  severity: string | null;
  vector: string | null;
} {
  if (!Array.isArray(metrics)) return { score: null, severity: null, vector: null };
  for (const m of metrics as Array<Record<string, unknown>>) {
    const cvss =
      (m.cvssV3_1 as Record<string, unknown> | undefined) ||
      (m.cvssV3_0 as Record<string, unknown> | undefined) ||
      (m.cvssV4_0 as Record<string, unknown> | undefined) ||
      (m.cvssV2_0 as Record<string, unknown> | undefined);
    if (cvss && typeof cvss.baseScore === 'number') {
      return {
        score: cvss.baseScore,
        severity: cvss.baseSeverity ? String(cvss.baseSeverity) : null,
        vector: cvss.vectorString ? String(cvss.vectorString) : null,
      };
    }
  }
  return { score: null, severity: null, vector: null };
}

async function fetchSingleCveFromMitre(cveId: string): Promise<CveDetailRow | null> {
  try {
    const raw = await httpGetText(
      `https://cveawg.mitre.org/api/cve/${encodeURIComponent(cveId)}`,
      8000
    );
    const json = JSON.parse(raw) as Record<string, unknown>;
    const meta = (json.cveMetadata || {}) as Record<string, unknown>;
    const containers = (json.containers || {}) as Record<string, unknown>;
    const cna = (containers.cna || {}) as Record<string, unknown>;
    const adpList = Array.isArray(containers.adp)
      ? (containers.adp as Array<Record<string, unknown>>)
      : [];

    const descriptions = Array.isArray(cna.descriptions)
      ? (cna.descriptions as Array<Record<string, unknown>>)
      : [];
    const enDesc =
      descriptions.find((d) => String(d.lang || '').startsWith('en')) || descriptions[0];
    const description = enDesc?.value ? String(enDesc.value).trim() : null;

    let title = cna.title ? String(cna.title).trim() : null;
    if (!title && description) {
      const firstLine = description
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(
          (l) =>
            l.length > 0 &&
            !/^in the linux kernel, the following vulnerability has been resolved:?$/i.test(l)
        );
      if (firstLine) {
        title = firstLine.length > 180 ? `${firstLine.slice(0, 177)}...` : firstLine;
      }
    }

    let cvss = extractCvssFromMetrics(cna.metrics);
    if (cvss.score === null) {
      for (const adp of adpList) {
        const found = extractCvssFromMetrics(adp.metrics);
        if (found.score !== null) {
          cvss = found;
          break;
        }
      }
    }

    let cwe: string | null = null;
    const allProblemTypes = [
      ...(Array.isArray(cna.problemTypes) ? (cna.problemTypes as Array<Record<string, unknown>>) : []),
      ...adpList.flatMap((a) =>
        Array.isArray(a.problemTypes) ? (a.problemTypes as Array<Record<string, unknown>>) : []
      ),
    ];
    for (const pt of allProblemTypes) {
      const ptDescs = Array.isArray(pt.descriptions)
        ? (pt.descriptions as Array<Record<string, unknown>>)
        : [];
      for (const pd of ptDescs) {
        const descStr = pd.description ? String(pd.description).trim() : '';
        const cweId = pd.cweId ? String(pd.cweId).trim() : '';
        if (descStr || cweId) {
          cwe = cweId && !descStr.includes(cweId) ? `${cweId} ${descStr}`.trim() : descStr || cweId;
          break;
        }
      }
      if (cwe) break;
    }

    const assigner = meta.assignerShortName ? String(meta.assignerShortName) : null;
    const publishedAt = meta.datePublished ? String(meta.datePublished).slice(0, 10) : null;

    return {
      cveId,
      title: title ? title.slice(0, 250) : null,
      description,
      severity: normalizeSeverity(cvss.severity, cvss.score),
      cvssScore: cvss.score,
      cvssVector: cvss.vector,
      cwe: cwe ? cwe.slice(0, 175) : null,
      assigner: assigner ? assigner.slice(0, 75) : null,
      publishedAt,
    };
  } catch {
    return null;
  }
}

export async function ensureCveDetailsCached(
  cveIds: string[]
): Promise<Map<string, CveDetailRow>> {
  const unique = [...new Set(cveIds.map((c) => c.toUpperCase()))];
  const map = new Map<string, CveDetailRow>();
  if (unique.length === 0) return map;

  const existingRows = await db('cve_details').whereIn('cve_id', unique).select('*');
  const staleThreshold = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const toFetch: string[] = [];

  for (const row of existingRows) {
    const item: CveDetailRow = {
      cveId: String(row.cve_id),
      title: row.title ? String(row.title) : null,
      description: row.description ? String(row.description) : null,
      severity: normalizeSeverity(row.severity, row.cvss_score ?? null),
      cvssScore:
        row.cvss_score !== null && row.cvss_score !== undefined ? Number(row.cvss_score) : null,
      cvssVector: row.cvss_vector ? String(row.cvss_vector) : null,
      cwe: row.cwe ? String(row.cwe) : null,
      assigner: row.assigner ? String(row.assigner) : null,
      publishedAt: row.published_at ? String(row.published_at) : null,
    };
    map.set(item.cveId, item);

    // Re-check once a week if CVSS score was still pending when first fetched
    const fetchedMs = row.fetched_at ? new Date(String(row.fetched_at)).getTime() : 0;
    if (item.cvssScore === null && fetchedMs < staleThreshold) {
      toFetch.push(item.cveId);
    }
  }

  for (const cveId of unique) {
    if (!map.has(cveId)) toFetch.push(cveId);
  }

  // Fetch missing CVEs from MITRE CVE 5.2 API in gentle batches of 5
  const BATCH = 5;
  const nowIso = new Date().toISOString();
  for (let i = 0; i < toFetch.length; i += BATCH) {
    const batch = toFetch.slice(i, i + BATCH);
    await Promise.all(
      batch.map(async (cveId) => {
        const fetched = await fetchSingleCveFromMitre(cveId);
        if (!fetched) return;
        map.set(cveId, fetched);

        const payload = {
          cve_id: cveId,
          title: fetched.title,
          description: fetched.description,
          severity: fetched.severity,
          cvss_score: fetched.cvssScore,
          cvss_vector: fetched.cvssVector,
          cwe: fetched.cwe,
          assigner: fetched.assigner,
          published_at: fetched.publishedAt,
          fetched_at: nowIso,
        };
        const exists = await db('cve_details').where({ cve_id: cveId }).first();
        if (exists) {
          await db('cve_details').where({ id: exists.id }).update(payload);
        } else {
          await db('cve_details').insert(payload);
        }
      })
    );
  }

  return map;
}

let syncInFlight: Promise<{
  ok: boolean;
  latestV7Version: string | null;
  latestV6Version: string | null;
  fetchedChangelogs: number;
  totalCachedReleases: number;
  error?: string;
}> | null = null;

export async function syncMikrotikChangelogs(): Promise<{
  ok: boolean;
  latestV7Version: string | null;
  latestV6Version: string | null;
  fetchedChangelogs: number;
  totalCachedReleases: number;
  error?: string;
}> {
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    const nowIso = new Date().toISOString();
    try {
      // 1. Fetch official RSS, NEWESTa7/a6, and Changelogs index in parallel
      const [rssRes, newestV7Res, newestV6Res, pageRes] = await Promise.allSettled([
        httpGetText(MIKROTIK_RSS_URL, 10000),
        httpGetText(MIKROTIK_NEWEST_V7_URL, 8000),
        httpGetText(MIKROTIK_NEWEST_V6_URL, 8000),
        httpGetText(MIKROTIK_CHANGELOGS_URL, 15000),
      ]);

      const discoveredMap = new Map<
        string,
        { version: string; releaseDate: string | null; changelogRaw?: string }
      >();

      // From RSS feed (includes full latest stable changelog!)
      if (rssRes.status === 'fulfilled') {
        for (const item of parseRssFeed(rssRes.value)) {
          discoveredMap.set(item.version, {
            version: item.version,
            releaseDate: item.releaseDate,
            changelogRaw: item.changelogRaw,
          });
        }
      }

      // From NEWESTa7.stable & NEWESTa6.stable
      let latestV7: string | null = null;
      let latestV6: string | null = null;

      if (newestV7Res.status === 'fulfilled') {
        const parts = newestV7Res.value.trim().split(/\s+/);
        const ver = extractRouterOsVersion(parts[0]);
        const ts = Number(parts[1]);
        const dateStr =
          ts > 1000000000 ? new Date(ts * 1000).toISOString().slice(0, 10) : null;
        if (ver) {
          latestV7 = ver;
          if (!discoveredMap.has(ver)) {
            discoveredMap.set(ver, { version: ver, releaseDate: dateStr });
          }
        }
      }

      if (newestV6Res.status === 'fulfilled') {
        const parts = newestV6Res.value.trim().split(/\s+/);
        const ver = extractRouterOsVersion(parts[0]);
        const ts = Number(parts[1]);
        const dateStr =
          ts > 1000000000 ? new Date(ts * 1000).toISOString().slice(0, 10) : null;
        if (ver) {
          latestV6 = ver;
          if (!discoveredMap.has(ver)) {
            discoveredMap.set(ver, { version: ver, releaseDate: dateStr });
          }
        }
      }

      // From official changelogs HTML page (all 260+ stable releases with dates)
      if (pageRes.status === 'fulfilled') {
        for (const item of parseChangelogsPageList(pageRes.value)) {
          const prev = discoveredMap.get(item.version);
          if (!prev) {
            discoveredMap.set(item.version, {
              version: item.version,
              releaseDate: item.releaseDate,
            });
          } else if (!prev.releaseDate && item.releaseDate) {
            prev.releaseDate = item.releaseDate;
          }
        }
      }

      if (discoveredMap.size === 0) {
        throw new Error(
          'Não foi possível consultar os feeds oficiais do MikroTik (verifique acesso HTTPS da VPS).'
        );
      }

      const allDiscovered = [...discoveredMap.values()];
      const v7List = allDiscovered
        .filter((r) => getMajorBranch(r.version) === 7)
        .sort((a, b) => compareVersions(b.version, a.version));
      const v6List = allDiscovered
        .filter((r) => getMajorBranch(r.version) === 6)
        .sort((a, b) => compareVersions(b.version, a.version));

      if (!latestV7 && v7List[0]) latestV7 = v7List[0].version;
      if (!latestV6 && v6List[0]) latestV6 = v6List[0].version;

      const latestV7Date =
        (latestV7 && discoveredMap.get(latestV7)?.releaseDate) || v7List[0]?.releaseDate || null;
      const latestV6Date =
        (latestV6 && discoveredMap.get(latestV6)?.releaseDate) || v6List[0]?.releaseDate || null;

      // Save any items that already came with changelog from RSS
      for (const item of allDiscovered) {
        if (item.changelogRaw) {
          await upsertReleaseRecord({
            version: item.version,
            releaseDate: item.releaseDate,
            changelogRaw: item.changelogRaw,
          });
        }
      }

      // Determine oldest installed v7 & v6 among registered MikroTik devices so we definitely cache changelogs covering them
      const mtkDevices = await db('devices')
        .whereRaw("LOWER(brand) LIKE '%mikrotik%'")
        .select('firmware_version');

      let oldestInstalledV7: string | null = null;
      let oldestInstalledV6: string | null = null;
      for (const d of mtkDevices) {
        const ver = extractRouterOsVersion(d.firmware_version);
        if (!ver) continue;
        const br = getMajorBranch(ver);
        if (br === 7) {
          if (!oldestInstalledV7 || compareVersions(ver, oldestInstalledV7) < 0) {
            oldestInstalledV7 = ver;
          }
        } else if (br === 6) {
          if (!oldestInstalledV6 || compareVersions(ver, oldestInstalledV6) < 0) {
            oldestInstalledV6 = ver;
          }
        }
      }

      // Pick releases to ensure cached in DB:
      // - Top 35 v7 stable + any v7 > oldestInstalledV7 (capped at 70)
      // - Top 25 v6 stable + any v6 > oldestInstalledV6 (capped at 45)
      const targetVersions = new Set<string>();
      v7List.slice(0, 35).forEach((r) => targetVersions.add(r.version));
      if (oldestInstalledV7) {
        v7List
          .filter((r) => compareVersions(r.version, oldestInstalledV7!) > 0)
          .slice(0, 70)
          .forEach((r) => targetVersions.add(r.version));
      }
      v6List.slice(0, 25).forEach((r) => targetVersions.add(r.version));
      if (oldestInstalledV6) {
        v6List
          .filter((r) => compareVersions(r.version, oldestInstalledV6!) > 0)
          .slice(0, 45)
          .forEach((r) => targetVersions.add(r.version));
      }

      // Check which target versions are already cached with non-empty changelog
      const existingCached = await db('mikrotik_releases')
        .whereNotNull('changelog_raw')
        .andWhere('changelog_raw', '!=', '')
        .select('version');
      const cachedSet = new Set(existingCached.map((r) => String(r.version)));

      const toFetch = [...targetVersions].filter((v) => !cachedSet.has(v));

      // Fetch missing CHANGELOG files from MikroTik CDN in gentle batches of 6
      let fetchedChangelogs = 0;
      const BATCH_SIZE = 6;
      for (let i = 0; i < toFetch.length; i += BATCH_SIZE) {
        const batch = toFetch.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map(async (ver) => {
            try {
              const changelogRaw = await httpGetText(
                `https://cdn.mikrotik.com/routeros/${ver}/CHANGELOG`,
                9000
              );
              const meta = discoveredMap.get(ver);
              await upsertReleaseRecord({
                version: ver,
                releaseDate: meta?.releaseDate || null,
                changelogRaw,
              });
              fetchedChangelogs++;
            } catch {
              // Some very old releases may not have a CDN CHANGELOG file; ignore cleanly
            }
          })
        );
      }

      // Enrich all CVEs found in cached releases via MITRE CVE API (cached in cve_details)
      const allRelCvesRows = await db('mikrotik_releases')
        .whereNotNull('cves_json')
        .select('cves_json');
      const allCveIds: string[] = [];
      for (const r of allRelCvesRows) {
        try {
          const arr = JSON.parse(String(r.cves_json)) as string[];
          allCveIds.push(...arr);
        } catch {
          // ignore
        }
      }
      if (allCveIds.length > 0) {
        await ensureCveDetailsCached(allCveIds);
      }

      // Update singleton sync state
      const stateRow = await db('mikrotik_sync_state').where({ id: 1 }).first();
      const statePayload = {
        latest_v7_version: latestV7,
        latest_v7_date: latestV7Date,
        latest_v6_version: latestV6,
        latest_v6_date: latestV6Date,
        last_sync_at: nowIso,
        last_sync_status: 'ok',
        last_sync_error: null,
      };
      if (stateRow) {
        await db('mikrotik_sync_state').where({ id: 1 }).update(statePayload);
      } else {
        await db('mikrotik_sync_state').insert({ id: 1, ...statePayload });
      }

      const countRow = await db('mikrotik_releases')
        .count<{ count: number | string }>('id as count')
        .first();

      return {
        ok: true,
        latestV7Version: latestV7,
        latestV6Version: latestV6,
        fetchedChangelogs,
        totalCachedReleases: Number(countRow?.count ?? 0),
      };
    } catch (err) {
      const errMsg = (err as Error).message || 'Falha ao sincronizar com MikroTik.';
      const stateRow = await db('mikrotik_sync_state').where({ id: 1 }).first();
      if (stateRow) {
        await db('mikrotik_sync_state').where({ id: 1 }).update({
          last_sync_at: nowIso,
          last_sync_status: 'error',
          last_sync_error: errMsg,
        });
      } else {
        await db('mikrotik_sync_state').insert({
          id: 1,
          last_sync_at: nowIso,
          last_sync_status: 'error',
          last_sync_error: errMsg,
        });
      }
      return {
        ok: false,
        latestV7Version: null,
        latestV6Version: null,
        fetchedChangelogs: 0,
        totalCachedReleases: 0,
        error: errMsg,
      };
    } finally {
      syncInFlight = null;
    }
  })();

  return syncInFlight;
}

interface CachedRelease {
  version: string;
  majorBranch: number;
  releaseDate: string | null;
  cves: string[];
  securityFixes: ChangelogFixItem[];
  criticalFixes: ChangelogFixItem[];
  allFixesCount: number;
  changelogRaw: string;
}

async function loadSyncStateAndReleases(): Promise<{
  syncState: MikrotikSyncState;
  releases: CachedRelease[];
}> {
  const [stateRow, releaseRows] = await Promise.all([
    db('mikrotik_sync_state').where({ id: 1 }).first(),
    db('mikrotik_releases').select('*'),
  ]);

  const releases: CachedRelease[] = releaseRows
    .map((r) => ({
      version: String(r.version),
      majorBranch: Number(r.major_branch),
      releaseDate: r.release_date ? String(r.release_date) : null,
      cves: r.cves_json ? (JSON.parse(String(r.cves_json)) as string[]) : [],
      securityFixes: r.security_fixes_json
        ? (JSON.parse(String(r.security_fixes_json)) as ChangelogFixItem[])
        : [],
      criticalFixes: r.critical_fixes_json
        ? (JSON.parse(String(r.critical_fixes_json)) as ChangelogFixItem[])
        : [],
      allFixesCount: Number(r.all_fixes_count || 0),
      changelogRaw: String(r.changelog_raw || ''),
    }))
    .sort((a, b) => compareVersions(b.version, a.version));

  const latestV7Rel = releases.find((r) => r.majorBranch === 7);
  const latestV6Rel = releases.find((r) => r.majorBranch === 6);

  const syncState: MikrotikSyncState = {
    latestV7Version: stateRow?.latest_v7_version || latestV7Rel?.version || null,
    latestV7Date: stateRow?.latest_v7_date || latestV7Rel?.releaseDate || null,
    latestV6Version: stateRow?.latest_v6_version || latestV6Rel?.version || null,
    latestV6Date: stateRow?.latest_v6_date || latestV6Rel?.releaseDate || null,
    lastSyncAt: stateRow?.last_sync_at || null,
    lastSyncStatus: stateRow?.last_sync_status || null,
    lastSyncError: stateRow?.last_sync_error || null,
    rssUrl: MIKROTIK_RSS_URL,
    changelogsUrl: MIKROTIK_CHANGELOGS_URL,
  };

  return { syncState, releases };
}

function fixAppliesToInstalledVersion(
  installedVer: string,
  fix: ChangelogFixItem
): boolean {
  // If the changelog explicitly states "(introduced in v7.25.2)", only flag devices running >= 7.25.2
  if (fix.introducedIn) {
    if (compareVersions(installedVer, fix.introducedIn) < 0) {
      return false;
    }
  }
  return true;
}

function evaluateDevice(
  deviceRow: Record<string, unknown>,
  syncState: MikrotikSyncState,
  releases: CachedRelease[],
  includeDetails: boolean,
  cveDetailsMap?: Map<string, CveDetailRow>
): DeviceFirmwareAdvisory {
  const rawVer = String(deviceRow.firmware_version || '').trim();
  const installedVersion = extractRouterOsVersion(rawVer);
  const majorBranch = installedVersion
    ? getMajorBranch(installedVersion)
    : deviceRow.routeros_version === 'v6'
      ? 6
      : 7;

  const latestBranchVersion =
    majorBranch === 6 ? syncState.latestV6Version : syncState.latestV7Version;
  const latestBranchDate =
    majorBranch === 6 ? syncState.latestV6Date : syncState.latestV7Date;

  if (!installedVersion || !latestBranchVersion) {
    return {
      deviceId: Number(deviceRow.id),
      companyId: Number(deviceRow.company_id),
      companyName: String(deviceRow.company_name || ''),
      deviceName: String(deviceRow.name || ''),
      ipAddress: String(deviceRow.ip_address || ''),
      model: String(deviceRow.model || ''),
      brand: String(deviceRow.brand || 'MikroTik'),
      installedVersionRaw: rawVer,
      installedVersion,
      majorBranch,
      latestBranchVersion,
      latestBranchDate,
      latestV7Version: syncState.latestV7Version,
      status: 'unknown',
      isLegacyV6: majorBranch === 6,
      versionsBehind: 0,
      cves: [],
      securityFixCount: 0,
      criticalFixCount: 0,
      networkFixCount: 0,
      totalFixesPending: 0,
      ...(includeDetails
        ? { securityFixes: [], criticalFixes: [], networkFixes: [], missingReleases: [] }
        : {}),
    };
  }

  const newerReleases = releases.filter(
    (r) =>
      r.majorBranch === majorBranch &&
      compareVersions(r.version, installedVersion) > 0
  );

  const isOutdated = compareVersions(latestBranchVersion, installedVersion) > 0;

  const cveMap = new Map<string, EnrichedCveItem>();
  const securityFixes: DeviceAdvisoryFix[] = [];
  const criticalFixes: DeviceAdvisoryFix[] = [];
  const networkFixes: DeviceAdvisoryFix[] = [];
  let totalFixesPending = 0;

  const missingReleases: DeviceFirmwareAdvisory['missingReleases'] = [];

  for (const rel of newerReleases) {
    const applicableSec = rel.securityFixes.filter((f) =>
      fixAppliesToInstalledVersion(installedVersion, f)
    );
    const applicableCritAll = rel.criticalFixes.filter((f) =>
      fixAppliesToInstalledVersion(installedVersion, f)
    );

    totalFixesPending += rel.allFixesCount;

    for (const f of applicableSec) {
      securityFixes.push({
        fixedIn: rel.version,
        releaseDate: rel.releaseDate,
        ...f,
      });
      for (const cve of f.cves) {
        if (!cveMap.has(cve)) {
          const det = cveDetailsMap?.get(cve);
          cveMap.set(cve, {
            cve,
            fixedIn: rel.version,
            releaseDate: rel.releaseDate,
            summary: `${f.module} - ${f.text}`,
            title: det?.title ?? null,
            description: det?.description ?? null,
            severity: det?.severity ?? 'UNKNOWN',
            cvssScore: det?.cvssScore ?? null,
            cvssVector: det?.cvssVector ?? null,
            cwe: det?.cwe ?? null,
            assigner: det?.assigner ?? null,
            publishedAt: det?.publishedAt ?? null,
          });
        }
      }
    }

    for (const f of applicableCritAll) {
      const item: DeviceAdvisoryFix = {
        fixedIn: rel.version,
        releaseDate: rel.releaseDate,
        ...f,
      };
      if (f.category === 'critical') criticalFixes.push(item);
      else networkFixes.push(item);
    }

    if (includeDetails) {
      missingReleases.push({
        version: rel.version,
        releaseDate: rel.releaseDate,
        cves: rel.cves,
        securityFixes: applicableSec,
        criticalFixes: applicableCritAll,
        allFixesCount: rel.allFixesCount,
      });
    }
  }

  const cves = [...cveMap.values()];
  const status: DeviceFirmwareAdvisory['status'] = !isOutdated
    ? 'up_to_date'
    : cves.length > 0 || securityFixes.length > 0
      ? 'vulnerable'
      : 'outdated';

  return {
    deviceId: Number(deviceRow.id),
    companyId: Number(deviceRow.company_id),
    companyName: String(deviceRow.company_name || ''),
    deviceName: String(deviceRow.name || ''),
    ipAddress: String(deviceRow.ip_address || ''),
    model: String(deviceRow.model || ''),
    brand: String(deviceRow.brand || 'MikroTik'),
    installedVersionRaw: rawVer,
    installedVersion,
    majorBranch,
    latestBranchVersion,
    latestBranchDate,
    latestV7Version: syncState.latestV7Version,
    status,
    isLegacyV6: majorBranch === 6,
    versionsBehind: newerReleases.length,
    cves,
    securityFixCount: securityFixes.length,
    criticalFixCount: criticalFixes.length,
    networkFixCount: networkFixes.length,
    totalFixesPending,
    ...(includeDetails
      ? {
          securityFixes,
          criticalFixes,
          networkFixes,
          missingReleases,
        }
      : {}),
  };
}

export async function getMikrotikAdvisorOverview() {
  let { syncState, releases } = await loadSyncStateAndReleases();

  // Auto-sync once if DB has never been synced yet
  if (!syncState.lastSyncAt && releases.length === 0) {
    await syncMikrotikChangelogs();
    const reloaded = await loadSyncStateAndReleases();
    syncState = reloaded.syncState;
    releases = reloaded.releases;
  }

  const deviceRows = await db('devices')
    .join('companies', 'devices.company_id', 'companies.id')
    .whereRaw("LOWER(devices.brand) LIKE '%mikrotik%'")
    .select('devices.*', 'companies.name as company_name')
    .orderBy('companies.name', 'asc')
    .orderBy('devices.name', 'asc');

  const advisories = deviceRows.map((row) =>
    evaluateDevice(row, syncState, releases, false)
  );

  // Group by company
  const byCompanyMap = new Map<
    number,
    {
      companyId: number;
      companyName: string;
      totalMikrotiks: number;
      vulnerableCount: number;
      outdatedCount: number;
      upToDateCount: number;
      unknownCount: number;
      devices: DeviceFirmwareAdvisory[];
    }
  >();

  const uniqueCves = new Set<string>();
  let vulnerable = 0;
  let outdated = 0;
  let upToDate = 0;
  let unknown = 0;

  for (const adv of advisories) {
    if (adv.status === 'vulnerable') vulnerable++;
    else if (adv.status === 'outdated') outdated++;
    else if (adv.status === 'up_to_date') upToDate++;
    else unknown++;

    for (const c of adv.cves) uniqueCves.add(c.cve);

    let group = byCompanyMap.get(adv.companyId);
    if (!group) {
      group = {
        companyId: adv.companyId,
        companyName: adv.companyName,
        totalMikrotiks: 0,
        vulnerableCount: 0,
        outdatedCount: 0,
        upToDateCount: 0,
        unknownCount: 0,
        devices: [],
      };
      byCompanyMap.set(adv.companyId, group);
    }
    group.totalMikrotiks++;
    if (adv.status === 'vulnerable') group.vulnerableCount++;
    else if (adv.status === 'outdated') group.outdatedCount++;
    else if (adv.status === 'up_to_date') group.upToDateCount++;
    else group.unknownCount++;
    group.devices.push(adv);
  }

  // Sort companies: most vulnerable first, then outdated, then alphabetical
  const companies = [...byCompanyMap.values()].sort(
    (a, b) =>
      b.vulnerableCount - a.vulnerableCount ||
      b.outdatedCount - a.outdatedCount ||
      a.companyName.localeCompare(b.companyName)
  );

  const recentReleases = [
    ...releases.filter((r) => r.majorBranch === 7).slice(0, 12),
    ...releases.filter((r) => r.majorBranch === 6).slice(0, 8),
  ].map((r) => ({
    version: r.version,
    majorBranch: r.majorBranch,
    releaseDate: r.releaseDate,
    cves: r.cves,
    securityFixesCount: r.securityFixes.length,
    criticalFixesCount: r.criticalFixes.length,
    allFixesCount: r.allFixesCount,
    changelogRaw: r.changelogRaw,
  }));

  return {
    syncState,
    summary: {
      totalMikrotiks: advisories.length,
      vulnerable,
      outdated,
      upToDate,
      unknown,
      totalUniqueCves: uniqueCves.size,
      cachedReleases: releases.length,
    },
    companies,
    recentReleases,
  };
}

export async function getDeviceAdvisoryDetail(
  deviceId: number
): Promise<{
  syncState: MikrotikSyncState;
  advisory: DeviceFirmwareAdvisory;
} | null> {
  const row = await db('devices')
    .join('companies', 'devices.company_id', 'companies.id')
    .where('devices.id', deviceId)
    .select('devices.*', 'companies.name as company_name')
    .first();

  if (!row) return null;

  let { syncState, releases } = await loadSyncStateAndReleases();
  if (!syncState.lastSyncAt && releases.length === 0) {
    await syncMikrotikChangelogs();
    const reloaded = await loadSyncStateAndReleases();
    syncState = reloaded.syncState;
    releases = reloaded.releases;
  }

  const firstPass = evaluateDevice(row, syncState, releases, true);
  // Ensure every CVE affecting this device has its full MITRE/CVSS description cached & attached
  const cveIds = firstPass.cves.map((c) => c.cve);
  const cveDetailsMap = await ensureCveDetailsCached(cveIds);

  return {
    syncState,
    advisory: evaluateDevice(row, syncState, releases, true, cveDetailsMap),
  };
}

/**
 * Lightweight map of deviceId -> brief advisory badge for CompanyDetailPage & DashboardPage.
 */
export async function getBriefAdvisoriesForDevices(
  deviceRows: Array<Record<string, unknown>>
): Promise<
  Record<
    number,
    {
      status: 'up_to_date' | 'outdated' | 'vulnerable' | 'unknown';
      installedVersion: string | null;
      latestBranchVersion: string | null;
      versionsBehind: number;
      cveCount: number;
      securityFixCount: number;
      criticalFixCount: number;
      isLegacyV6: boolean;
    }
  >
> {
  const { syncState, releases } = await loadSyncStateAndReleases();
  const map: Record<
    number,
    {
      status: 'up_to_date' | 'outdated' | 'vulnerable' | 'unknown';
      installedVersion: string | null;
      latestBranchVersion: string | null;
      versionsBehind: number;
      cveCount: number;
      securityFixCount: number;
      criticalFixCount: number;
      isLegacyV6: boolean;
    }
  > = {};

  for (const row of deviceRows) {
    if (!String(row.brand || '').toLowerCase().includes('mikrotik')) continue;
    const adv = evaluateDevice(row, syncState, releases, false);
    map[adv.deviceId] = {
      status: adv.status,
      installedVersion: adv.installedVersion,
      latestBranchVersion: adv.latestBranchVersion,
      versionsBehind: adv.versionsBehind,
      cveCount: adv.cves.length,
      securityFixCount: adv.securityFixCount,
      criticalFixCount: adv.criticalFixCount,
      isLegacyV6: adv.isLegacyV6,
    };
  }

  return map;
}
