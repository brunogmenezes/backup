export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: string;
  twoFactorEnabled: boolean;
  lastLoginAt?: string | null;
}

export interface Company {
  id: number;
  name: string;
  slug: string;
  document: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  ftpUsername: string;
  ftpPassword: string;
  ftpDirectory: string;
  ftpSynced: boolean;
  alertWhatsappId: string;
  notes: string;
  deviceCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface Device {
  id: number;
  companyId: number;
  name: string;
  ipAddress: string;
  username: string;
  password: string;
  hasGreVpn: boolean;
  greRemoteIp: string;
  greVpsIp: string;
  greVpsTunnelIp: string;
  greTunnelIp: string;
  greInterfaceName: string;
  greRoutes: string;
  greVpsProvisioned: boolean;
  snmpCommunity: string;
  brand: string;
  model: string;
  routerOsVersion: 'v6' | 'v7';
  firmwareVersion: string;
  winboxPort: number;
  sshPort: number;
  ftpUsernameOverride: string;
  ftpPasswordOverride: string;
  lastBackupAt: string | null;
  lastBackupFile: string | null;
  lastBackupSize: number | null;
  isOnline: boolean | null;
  lastPingAt: string | null;
  lastPingMs: number | null;
  lastPingTarget: string | null;
  lastSshCheckAt: string | null;
  lastSshStatus: 'ok' | 'changed' | 'error' | null;
  hasUnseenChanges: boolean;
  notes: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface BackupFileInfo {
  fileName: string;
  relativePath: string;
  size: number;
  modifiedAt: string;
}

export interface PureFtpConfigSummary {
  enabled: boolean;
  mode: 'mysql' | 'local';
  serverHost: string;
  serverPort: number;
  table: string;
  crypt: string;
  baseDir: string;
  backupStoragePath: string;
}

export interface PureFtpUser {
  username: string;
  status: string;
  uid: string;
  gid: string;
  directory: string;
  comment?: string;
  source: 'mysql' | 'local';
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

export interface DeviceFieldChange {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface SshAuditCheckRecord {
  id: number;
  deviceId: number;
  companyId: number;
  status: 'ok' | 'changed' | 'error';
  triggerType: 'scheduled' | 'manual';
  targetHost: string;
  changes: DeviceFieldChange[];
  snapshot: {
    identity?: string;
    brand?: string;
    model?: string;
    firmwareVersion?: string;
    uptime?: string;
    serialNumber?: string;
    snmpCommunity?: string;
    winboxPort?: number | null;
  } | null;
  errorMessage: string | null;
  alertAcknowledged: boolean;
  checkedAt: string;
}

export interface DashboardUnseenChangeAlert extends SshAuditCheckRecord {
  deviceName: string;
  deviceIp: string;
  companyName: string;
}

export interface DashboardData {
  stats: {
    totalCompanies: number;
    totalDevices: number;
    mikrotikCount: number;
    greCount: number;
    backupOk: number;
    backupWarning: number;
    backupCritical: number;
    backupNever: number;
    onlineCount: number;
    offlineCount: number;
    unknownCount: number;
    unseenChangeCount: number;
  };
  pureFtp: PureFtpConfigSummary;
  offlineDevices: Array<{
    id: number;
    companyId: number;
    companyName: string;
    name: string;
    targetIp: string;
    hasGreVpn: boolean;
    lastPingAt: string | null;
  }>;
  unseenChangeAlerts: DashboardUnseenChangeAlert[];
  alerts: Array<{
    id: number;
    companyId: number;
    companyName: string;
    name: string;
    ipAddress: string;
    brand: string;
    model: string;
    lastBackupAt: string | null;
    status: 'warning' | 'critical' | 'never';
  }>;
  recentCompanies: Array<{
    id: number;
    name: string;
    slug: string;
    ftpUsername: string | null;
    ftpSynced: boolean;
    deviceCount: number;
  }>;
}
