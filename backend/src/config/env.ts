import dotenv from 'dotenv';
import path from 'path';

// Load .env from project root first, then backend/.env if present
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const projectRoot = path.resolve(__dirname, '../../..');

function resolvePath(inputPath: string): string {
  if (path.isAbsolute(inputPath)) return inputPath;
  return path.resolve(projectRoot, inputPath);
}

export const env = {
  port: Number(process.env.PORT || 3001),
  nodeEnv: process.env.NODE_ENV || 'development',
  appName: process.env.APP_NAME || 'NetSolutions Consultoria',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  jwtSecret: process.env.JWT_SECRET || 'dev-jwt-secret-change-in-production-32chars',
  encryptionKey:
    process.env.ENCRYPTION_KEY ||
    'dev-encryption-key-change-in-production-32chars',
  require2fa: (process.env.REQUIRE_2FA ?? 'true').toLowerCase() === 'true',

  admin: {
    name: process.env.ADMIN_NAME || 'Administrador',
    email: process.env.ADMIN_EMAIL || 'admin@consultoria.local',
    password: process.env.ADMIN_PASSWORD || 'Admin@123',
  },

  db: {
    client: (process.env.DB_CLIENT || 'sqlite').toLowerCase() as 'sqlite' | 'mysql',
    sqlitePath: resolvePath(process.env.SQLITE_PATH || './data/netsolutions.sqlite'),
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'netsolutions',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'netsolutions_db',
  },

  pureFtp: {
    enabled: (process.env.PUREFTP_ENABLED ?? 'false').toLowerCase() === 'true',
    serverHost: process.env.PUREFTP_SERVER_HOST || 'ftp.seudominio.com.br',
    serverPort: Number(process.env.PUREFTP_SERVER_PORT || 21),
    dbHost: process.env.PUREFTP_DB_HOST || '127.0.0.1',
    dbPort: Number(process.env.PUREFTP_DB_PORT || 3306),
    dbUser: process.env.PUREFTP_DB_USER || 'pureftpd',
    dbPassword: process.env.PUREFTP_DB_PASSWORD || '',
    dbName: process.env.PUREFTP_DB_NAME || 'pureftpd',
    table: process.env.PUREFTP_TABLE || 'ftpd',
    colUser: process.env.PUREFTP_COL_USER || 'User',
    colPassword: process.env.PUREFTP_COL_PASSWORD || 'Password',
    colStatus: process.env.PUREFTP_COL_STATUS || 'status',
    colUid: process.env.PUREFTP_COL_UID || 'Uid',
    colGid: process.env.PUREFTP_COL_GID || 'Gid',
    colDir: process.env.PUREFTP_COL_DIR || 'Dir',
    colComment: process.env.PUREFTP_COL_COMMENT || 'comment',
    crypt: (process.env.PUREFTP_CRYPT || 'md5').toLowerCase() as
      | 'md5'
      | 'sha256'
      | 'cleartext',
    defaultUid: String(process.env.PUREFTP_DEFAULT_UID || '2001'),
    defaultGid: String(process.env.PUREFTP_DEFAULT_GID || '2001'),
    baseDir: process.env.PUREFTP_BASE_DIR || '/var/pure-ftpd',
  },

  backup: {
    storagePath: resolvePath(process.env.BACKUP_STORAGE_PATH || './backups_ftp'),
    scanIntervalMinutes: Number(process.env.BACKUP_SCAN_INTERVAL_MINUTES || 15),
  },

  vpsGre: {
    enabled: (process.env.VPS_GRE_MANAGE_ENABLED ?? 'false').toLowerCase() === 'true',
    publicIp: process.env.VPS_PUBLIC_IP || process.env.PUREFTP_SERVER_HOST || '45.224.128.87',
    interfacesFile: process.env.VPS_INTERFACES_FILE || '/etc/network/interfaces',
    interfacesDir: process.env.VPS_INTERFACES_DIR || '/etc/network/interfaces.d',
  },

  heartbeat: {
    intervalMinutes: Number(process.env.HEARTBEAT_INTERVAL_MINUTES ?? 5),
  },

  sshAudit: {
    intervalMinutes: Number(process.env.SSH_AUDIT_INTERVAL_MINUTES ?? 360),
  },
};
