import bcrypt from 'bcryptjs';
import fs from 'fs';
import { db } from './connection';
import { env } from '../config/env';

export async function runMigrations(): Promise<void> {
  // Ensure backup storage directory exists locally
  if (!fs.existsSync(env.backup.storagePath)) {
    fs.mkdirSync(env.backup.storagePath, { recursive: true });
  }

  // 1. Users table (Authentication + Google 2FA TOTP)
  const hasUsers = await db.schema.hasTable('users');
  if (!hasUsers) {
    await db.schema.createTable('users', (table) => {
      table.increments('id').primary();
      table.string('name', 120).notNullable();
      table.string('email', 160).notNullable().unique();
      table.string('password_hash', 255).notNullable();
      table.string('role', 32).notNullable().defaultTo('admin');
      table.boolean('two_factor_enabled').notNullable().defaultTo(false);
      table.text('two_factor_secret_enc').nullable();
      table.timestamp('last_login_at').nullable();
      table.timestamp('created_at').defaultTo(db.fn.now());
      table.timestamp('updated_at').defaultTo(db.fn.now());
    });
  }

  // 2. Companies table (Empresas de consultoria + credencial FTP Pure-FTPd)
  const hasCompanies = await db.schema.hasTable('companies');
  if (!hasCompanies) {
    await db.schema.createTable('companies', (table) => {
      table.increments('id').primary();
      table.string('name', 160).notNullable();
      table.string('slug', 120).notNullable().unique();
      table.string('document', 40).nullable(); // CNPJ / CPF
      table.string('contact_name', 120).nullable();
      table.string('contact_email', 160).nullable();
      table.string('contact_phone', 40).nullable();
      table.string('ftp_username', 80).nullable();
      table.text('ftp_password_enc').nullable();
      table.string('ftp_directory', 255).nullable();
      table.boolean('ftp_synced').notNullable().defaultTo(false);
      table.text('notes').nullable();
      table.timestamp('created_at').defaultTo(db.fn.now());
      table.timestamp('updated_at').defaultTo(db.fn.now());
    });
  }

  // 3. Devices table (Dispositivos dentro da empresa)
  const hasDevices = await db.schema.hasTable('devices');
  if (!hasDevices) {
    await db.schema.createTable('devices', (table) => {
      table.increments('id').primary();
      table
        .integer('company_id')
        .unsigned()
        .notNullable()
        .references('id')
        .inTable('companies')
        .onDelete('CASCADE');
      table.string('name', 140).notNullable();
      table.string('ip_address', 80).notNullable();
      table.string('username', 100).notNullable();
      table.text('password_enc').notNullable();
      table.boolean('has_gre_vpn').notNullable().defaultTo(false);
      table.string('gre_remote_ip', 80).nullable();
      table.string('gre_vps_ip', 80).nullable();
      table.string('gre_vps_tunnel_ip', 80).nullable();
      table.string('gre_tunnel_ip', 80).nullable();
      table.string('gre_interface_name', 32).nullable();
      table.text('gre_routes').nullable();
      table.boolean('gre_vps_provisioned').notNullable().defaultTo(false);
      table.string('snmp_community', 120).nullable();
      table.string('brand', 80).notNullable().defaultTo('MikroTik');
      table.string('model', 120).notNullable().defaultTo('');
      table.string('routeros_version', 16).notNullable().defaultTo('v7');
      table.string('firmware_version', 80).nullable();
      table.integer('winbox_port').nullable().defaultTo(8291);
      table.integer('ssh_port').nullable().defaultTo(22);
      table.string('ftp_username_override', 80).nullable();
      table.text('ftp_password_override_enc').nullable();
      table.string('last_backup_at', 40).nullable();
      table.string('last_backup_file', 255).nullable();
      table.integer('last_backup_size').nullable();
      table.boolean('is_online').nullable();
      table.string('last_ping_at', 40).nullable();
      table.float('last_ping_ms').nullable();
      table.string('last_ping_target', 80).nullable();
      table.string('last_ssh_check_at', 40).nullable();
      table.string('last_ssh_status', 16).nullable();
      table.boolean('has_unseen_changes').notNullable().defaultTo(false);
      table.text('notes').nullable();
      table.timestamp('created_at').defaultTo(db.fn.now());
      table.timestamp('updated_at').defaultTo(db.fn.now());
    });
  }

  // Incremental column migrations for existing databases (e.g. VPS MariaDB)
  const deviceExtraColumns: Array<{
    name: string;
    add: (table: import('knex').Knex.AlterTableBuilder) => void;
  }> = [
    { name: 'gre_vps_ip', add: (t) => t.string('gre_vps_ip', 80).nullable() },
    { name: 'gre_vps_tunnel_ip', add: (t) => t.string('gre_vps_tunnel_ip', 80).nullable() },
    { name: 'gre_routes', add: (t) => t.text('gre_routes').nullable() },
    {
      name: 'gre_vps_provisioned',
      add: (t) => t.boolean('gre_vps_provisioned').notNullable().defaultTo(false),
    },
    { name: 'firmware_version', add: (t) => t.string('firmware_version', 80).nullable() },
    { name: 'is_online', add: (t) => t.boolean('is_online').nullable() },
    { name: 'last_ping_at', add: (t) => t.string('last_ping_at', 40).nullable() },
    { name: 'last_ping_ms', add: (t) => t.float('last_ping_ms').nullable() },
    { name: 'last_ping_target', add: (t) => t.string('last_ping_target', 80).nullable() },
    { name: 'last_ssh_check_at', add: (t) => t.string('last_ssh_check_at', 40).nullable() },
    { name: 'last_ssh_status', add: (t) => t.string('last_ssh_status', 16).nullable() },
    {
      name: 'has_unseen_changes',
      add: (t) => t.boolean('has_unseen_changes').notNullable().defaultTo(false),
    },
  ];
  for (const col of deviceExtraColumns) {
    const exists = await db.schema.hasColumn('devices', col.name);
    if (!exists) {
      await db.schema.alterTable('devices', col.add);
    }
  }

  // 4. SSH Audit & Change History table
  const hasSshChecks = await db.schema.hasTable('device_ssh_checks');
  if (!hasSshChecks) {
    await db.schema.createTable('device_ssh_checks', (table) => {
      table.increments('id').primary();
      table
        .integer('device_id')
        .unsigned()
        .notNullable()
        .references('id')
        .inTable('devices')
        .onDelete('CASCADE');
      table
        .integer('company_id')
        .unsigned()
        .notNullable()
        .references('id')
        .inTable('companies')
        .onDelete('CASCADE');
      table.string('status', 16).notNullable(); // 'ok' | 'changed' | 'error'
      table.string('trigger_type', 16).notNullable().defaultTo('scheduled'); // 'scheduled' | 'manual'
      table.string('target_host', 80).nullable();
      table.text('changes_json').nullable();
      table.text('snapshot_json').nullable();
      table.text('error_message').nullable();
      table.boolean('alert_acknowledged').notNullable().defaultTo(false);
      table.string('checked_at', 40).notNullable();
    });
  }

  // 5. Local Pure-FTPd mirror table (for dev/offline mode or audit)
  const hasFtpMirror = await db.schema.hasTable('ftp_accounts_local');
  if (!hasFtpMirror) {
    await db.schema.createTable('ftp_accounts_local', (table) => {
      table.increments('id').primary();
      table.string('username', 80).notNullable().unique();
      table.string('password_hash', 255).notNullable();
      table.string('directory', 255).notNullable();
      table.string('status', 8).notNullable().defaultTo('1');
      table.integer('uid').notNullable().defaultTo(2001);
      table.integer('gid').notNullable().defaultTo(2001);
      table.timestamp('updated_at').defaultTo(db.fn.now());
    });
  }

  // Seed default admin user if table is empty
  const existingUsers = await db('users').count<{ count: number | string }>('id as count').first();
  const totalUsers = Number(existingUsers?.count ?? 0);
  if (totalUsers === 0) {
    const passwordHash = await bcrypt.hash(env.admin.password, 12);
    await db('users').insert({
      name: env.admin.name,
      email: env.admin.email.toLowerCase(),
      password_hash: passwordHash,
      role: 'admin',
      two_factor_enabled: false,
    });
    console.log(
      `[Seed] Usuário administrador criado: ${env.admin.email} (defina o 2FA no primeiro login)`
    );
  }
}
