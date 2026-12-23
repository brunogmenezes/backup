import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { env } from '../config/env';

const execFileAsync = promisify(execFile);

const RESERVED_IFACES = new Set([
  'lo',
  'eth0',
  'eth1',
  'ens18',
  'ens19',
  'enp0s3',
  'docker0',
  'gre0',
  'gretap0',
  'erspan0',
  'tunl0',
  'sit0',
]);

const IPV4_REGEX =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

const CIDR_REGEX =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\/([1-9]|[12]\d|3[0-2])$/;

const ROUTE_LINE_REGEX =
  /^((?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}\/(?:[1-9]|[12]\d|3[0-2]))(?:\s+via\s+((?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}))?$/;

export interface GreTunnelSpec {
  interfaceName: string;
  vpsPublicIp: string;
  remotePublicIp: string;
  vpsTunnelIp: string; // e.g. 172.16.196.1/30 or 172.16.201.0/31
  mikrotikTunnelIp?: string; // e.g. 172.16.196.2/30 or 172.16.201.1/31
  routes?: string; // newline-separated CIDRs or "CIDR via IP"
  companyName?: string;
  deviceName?: string;
}

export interface ParsedVpsTunnel {
  interfaceName: string;
  address: string;
  localIp: string;
  remoteIp: string;
  routes: string[];
  sourceFile: string;
  managedByNetSolutions: boolean;
  isUp: boolean;
}

export function validateInterfaceName(name: string): string {
  const clean = name.trim().toLowerCase();
  if (!/^[a-z][a-z0-9_-]{1,14}$/.test(clean)) {
    throw new Error(
      'Nome da interface GRE inválido. Use 2 a 15 caracteres (letras minúsculas, números, _ ou -, começando com letra). Ex: bjnet04'
    );
  }
  if (RESERVED_IFACES.has(clean)) {
    throw new Error(`Nome de interface reservado pelo sistema: ${clean}`);
  }
  return clean;
}

export function validateIpv4(ip: string, label: string): string {
  const clean = ip.trim();
  if (!IPV4_REGEX.test(clean)) {
    throw new Error(`${label} inválido: "${ip}". Use um endereço IPv4 válido (ex: 170.239.140.255).`);
  }
  return clean;
}

export function validateCidr(cidr: string, label: string): string {
  const clean = cidr.trim();
  if (!CIDR_REGEX.test(clean)) {
    throw new Error(`${label} inválido: "${cidr}". Use formato IP/máscara (ex: 172.16.196.1/30 ou 172.16.201.0/31).`);
  }
  return clean;
}

export function parseAndValidateRoutes(rawRoutes?: string): string[] {
  if (!rawRoutes || !rawRoutes.trim()) return [];
  const lines = rawRoutes
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const valid: string[] = [];
  for (const line of lines) {
    const match = line.match(ROUTE_LINE_REGEX);
    if (!match) {
      throw new Error(
        `Rota inválida: "${line}". Use "CIDR" (ex: 172.16.101.0/29) ou "CIDR via IP" (ex: 172.16.10.2/32 via 172.16.201.1).`
      );
    }
    valid.push(match[2] ? `${match[1]} via ${match[2]}` : match[1]);
  }
  return valid;
}

/**
 * Given a VPS tunnel IP like 172.16.196.1/30 or 172.16.201.0/31,
 * automatically computes the peer MikroTik IP (172.16.196.2/30 or 172.16.201.1/31).
 */
export function computePeerTunnelIp(vpsTunnelCidr: string): string {
  const clean = vpsTunnelCidr.trim();
  const match = clean.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(30|31)$/);
  if (!match) return '';
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  const prefix = Number(match[5]);

  if (prefix === 30) {
    const mod = d % 4;
    if (mod === 1) return `${a}.${b}.${c}.${d + 1}/30`;
    if (mod === 2) return `${a}.${b}.${c}.${d - 1}/30`;
  } else if (prefix === 31) {
    const mod = d % 2;
    if (mod === 0) return `${a}.${b}.${c}.${d + 1}/31`;
    if (mod === 1) return `${a}.${b}.${c}.${d - 1}/31`;
  }
  return '';
}

export function buildDebianInterfacesBlock(spec: GreTunnelSpec): {
  interfaceName: string;
  fileName: string;
  configText: string;
} {
  const iface = validateInterfaceName(spec.interfaceName);
  const localIp = validateIpv4(spec.vpsPublicIp || env.vpsGre.publicIp, 'IP público da VPS');
  const remoteIp = validateIpv4(spec.remotePublicIp, 'IP público remoto (MikroTik)');
  const vpsTunnelIp = validateCidr(spec.vpsTunnelIp, 'IP do túnel na VPS');
  const routes = parseAndValidateRoutes(spec.routes);

  const lines: string[] = [];
  lines.push(
    `# Gerenciado pelo NetSolutions — ${spec.companyName || 'Cliente'}${spec.deviceName ? ` / ${spec.deviceName}` : ''}`
  );
  lines.push(`auto ${iface}`);
  lines.push(`iface ${iface} inet static`);
  lines.push(`        address ${vpsTunnelIp}`);
  lines.push(
    `pre-up ip tunnel add ${iface} mode gre local ${localIp} remote ${remoteIp} ttl 255`
  );

  for (const r of routes) {
    lines.push(`up ip route add ${r} dev ${iface}`);
  }
  for (const r of routes) {
    lines.push(`pre-down ip route del ${r} dev ${iface}`);
  }
  lines.push(`post-down ip tunnel del ${iface}`);
  lines.push('');

  return {
    interfaceName: iface,
    fileName: `netsolutions-gre-${iface}`,
    configText: lines.join('\n'),
  };
}

function parseInterfacesContent(
  content: string,
  sourceFile: string,
  managed: boolean,
  activeIfaces: Set<string>
): ParsedVpsTunnel[] {
  const results: ParsedVpsTunnel[] = [];
  const lines = content.split(/\r?\n/);

  let current: ParsedVpsTunnel | null = null;

  const flush = () => {
    if (current && current.remoteIp) {
      results.push(current);
    }
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const ifaceMatch = line.match(/^iface\s+([a-zA-Z0-9_-]+)\s+inet\s+static/);
    if (ifaceMatch) {
      flush();
      const name = ifaceMatch[1];
      current = {
        interfaceName: name,
        address: '',
        localIp: '',
        remoteIp: '',
        routes: [],
        sourceFile,
        managedByNetSolutions: managed,
        isUp: activeIfaces.has(name),
      };
      continue;
    }

    if (!current) continue;

    if (line.startsWith('auto ') || line.startsWith('allow-hotplug ')) {
      flush();
      continue;
    }

    const addrMatch = line.match(/^address\s+(\S+)/);
    if (addrMatch) {
      current.address = addrMatch[1];
      continue;
    }

    const greMatch = line.match(
      /mode\s+gre\s+local\s+(\S+)\s+remote\s+(\S+)/
    );
    if (greMatch) {
      current.localIp = greMatch[1];
      current.remoteIp = greMatch[2];
      continue;
    }

    const routeMatch = line.match(/^up\s+ip\s+route\s+add\s+(.+?)\s+dev\s+\S+/);
    if (routeMatch) {
      current.routes.push(routeMatch[1].trim());
    }
  }
  flush();

  return results;
}

async function getActiveLinuxInterfaces(): Promise<Set<string>> {
  const active = new Set<string>();
  try {
    const { stdout } = await execFileAsync('ip', ['-o', 'link', 'show'], {
      env: { ...process.env, PATH: '/usr/local/sbin:/usr/sbin:/sbin:/usr/bin:/bin' },
      timeout: 3000,
    });
    for (const line of stdout.split('\n')) {
      // Format: 5: bjnet01@NONE: <POINTOPOINT,NOARP,UP,LOWER_UP> ...
      const m = line.match(/^\d+:\s+([^:@]+)[@:]/);
      if (m && line.includes('UP')) {
        active.add(m[1].trim());
      }
    }
  } catch {
    // ignore on non-Linux or restricted environments
  }
  return active;
}

export async function listVpsGreTunnels(): Promise<{
  manageEnabled: boolean;
  vpsPublicIp: string;
  interfacesDir: string;
  tunnels: ParsedVpsTunnel[];
}> {
  const activeIfaces = await getActiveLinuxInterfaces();
  const tunnels: ParsedVpsTunnel[] = [];

  if (fs.existsSync(env.vpsGre.interfacesFile)) {
    try {
      const content = fs.readFileSync(env.vpsGre.interfacesFile, 'utf8');
      tunnels.push(
        ...parseInterfacesContent(content, env.vpsGre.interfacesFile, false, activeIfaces)
      );
    } catch {
      // unreadable
    }
  }

  if (fs.existsSync(env.vpsGre.interfacesDir)) {
    try {
      const files = fs.readdirSync(env.vpsGre.interfacesDir).sort();
      for (const f of files) {
        const full = path.join(env.vpsGre.interfacesDir, f);
        if (!fs.statSync(full).isFile()) continue;
        const content = fs.readFileSync(full, 'utf8');
        tunnels.push(
          ...parseInterfacesContent(
            content,
            full,
            f.startsWith('netsolutions-gre-'),
            activeIfaces
          )
        );
      }
    } catch {
      // unreadable
    }
  }

  return {
    manageEnabled: env.vpsGre.enabled,
    vpsPublicIp: env.vpsGre.publicIp,
    interfacesDir: env.vpsGre.interfacesDir,
    tunnels,
  };
}

export async function suggestNextGreInterfaceName(
  companyBase: string,
  usedDeviceIfaces: string[] = []
): Promise<string> {
  const cleanBase =
    companyBase
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .replace(/^[0-9]+/, '')
      .slice(0, 13) || 'gre';

  const used = new Set<string>(
    usedDeviceIfaces.map((s) => s.trim().toLowerCase()).filter(Boolean)
  );

  try {
    const vpsData = await listVpsGreTunnels();
    for (const t of vpsData.tunnels) {
      used.add(t.interfaceName.trim().toLowerCase());
    }
  } catch {
    // ignore if unavailable
  }

  for (let n = 1; n <= 99; n++) {
    const suffix = String(n).padStart(2, '0');
    const candidate = `${cleanBase}${suffix}`;
    if (!used.has(candidate) && !RESERVED_IFACES.has(candidate)) {
      return candidate;
    }
  }
  return `${cleanBase}99`;
}

export function isManualInterfaceInMainFile(interfaceName: string): boolean {
  if (!fs.existsSync(env.vpsGre.interfacesFile)) return false;
  try {
    const mainContent = fs.readFileSync(env.vpsGre.interfacesFile, 'utf8');
    const regex = new RegExp(`^\\s*iface\\s+${interfaceName}\\s+`, 'm');
    return regex.test(mainContent);
  } catch {
    return false;
  }
}

export async function provisionVpsGreTunnel(spec: GreTunnelSpec): Promise<{
  applied: boolean;
  filePath: string;
  interfaceName: string;
  configText: string;
  output: string;
}> {
  const { interfaceName, fileName, configText } = buildDebianInterfacesBlock(spec);
  const filePath = path.join(env.vpsGre.interfacesDir, fileName);

  if (!env.vpsGre.enabled) {
    return {
      applied: false,
      filePath,
      interfaceName,
      configText,
      output:
        'Modo somente geração ativo (VPS_GRE_MANAGE_ENABLED=false). Copie o bloco ou ative VPS_GRE_MANAGE_ENABLED=true no .env da VPS.',
    };
  }

  // Prevent colliding with an existing manually configured interface in /etc/network/interfaces
  if (fs.existsSync(env.vpsGre.interfacesFile)) {
    const mainContent = fs.readFileSync(env.vpsGre.interfacesFile, 'utf8');
    const regex = new RegExp(`^\\s*iface\\s+${interfaceName}\\s+`, 'm');
    if (regex.test(mainContent)) {
      throw new Error(
        `A interface "${interfaceName}" já está definida manualmente em ${env.vpsGre.interfacesFile}. Escolha outro nome (ex: ${interfaceName}b) ou remova a definição manual primeiro.`
      );
    }
  }

  if (!fs.existsSync(env.vpsGre.interfacesDir)) {
    fs.mkdirSync(env.vpsGre.interfacesDir, { recursive: true });
  }

  const execOpts = {
    env: { ...process.env, PATH: '/usr/local/sbin:/usr/sbin:/sbin:/usr/bin:/bin' },
    timeout: 15000,
  };

  // Always bring down any existing tunnel cleanly (even if previously configured or partially up)
  try {
    await execFileAsync('ifdown', ['--force', interfaceName], execOpts);
  } catch {
    // interface might not be in ifstate yet
  }
  try {
    await execFileAsync('ip', ['link', 'set', 'dev', interfaceName, 'down'], execOpts);
  } catch {
    // ignore if already down or absent
  }
  try {
    await execFileAsync('ip', ['tunnel', 'del', interfaceName], execOpts);
  } catch {
    // ignore if already deleted
  }

  fs.writeFileSync(filePath, configText, { encoding: 'utf8', mode: 0o644 });

  try {
    const { stdout, stderr } = await execFileAsync('ifup', ['--force', interfaceName], execOpts);
    // Double-check kernel interface actually came up
    await execFileAsync('ip', ['link', 'show', interfaceName], execOpts);
    return {
      applied: true,
      filePath,
      interfaceName,
      configText,
      output: (stdout || stderr || `Interface ${interfaceName} recriada e ativada com sucesso na VPS!`).trim(),
    };
  } catch (err) {
    const error = err as { stderr?: string; stdout?: string; message: string };
    throw new Error(
      `Arquivo ${filePath} salvo, mas "ifup --force ${interfaceName}" falhou: ${error.stderr || error.stdout || error.message}`
    );
  }
}

export async function removeVpsGreTunnel(rawInterfaceName: string): Promise<{
  removed: boolean;
  filePath: string;
  message: string;
}> {
  const interfaceName = validateInterfaceName(rawInterfaceName);
  const filePath = path.join(
    env.vpsGre.interfacesDir,
    `netsolutions-gre-${interfaceName}`
  );

  if (!env.vpsGre.enabled) {
    throw new Error('VPS_GRE_MANAGE_ENABLED=false. Ative na VPS para remover túneis automaticamente.');
  }

  if (!fs.existsSync(filePath)) {
    throw new Error(
      `Somente túneis gerenciados pelo NetSolutions (${filePath}) podem ser removidos pelo painel.`
    );
  }

  const execOpts = {
    env: { ...process.env, PATH: '/usr/local/sbin:/usr/sbin:/sbin:/usr/bin:/bin' },
    timeout: 15000,
  };

  try {
    await execFileAsync('ifdown', ['--force', interfaceName], execOpts);
  } catch {
    // ignore if already down
  }
  try {
    await execFileAsync('ip', ['link', 'set', 'dev', interfaceName, 'down'], execOpts);
  } catch {
    // ignore
  }
  try {
    await execFileAsync('ip', ['tunnel', 'del', interfaceName], execOpts);
  } catch {
    // ignore
  }

  fs.unlinkSync(filePath);

  return {
    removed: true,
    filePath,
    message: `Túnel GRE "${interfaceName}" derrubado e removido de ${filePath}.`,
  };
}
