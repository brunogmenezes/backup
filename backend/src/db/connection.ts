import fs from 'fs';
import path from 'path';
import knex, { Knex } from 'knex';
import { env } from '../config/env';

function createDbInstance(): Knex {
  if (env.db.client === 'mysql') {
    return knex({
      client: 'mysql2',
      connection: {
        host: env.db.host,
        port: env.db.port,
        user: env.db.user,
        password: env.db.password,
        database: env.db.database,
        charset: 'utf8mb4',
      },
      pool: { min: 1, max: 10 },
    });
  }

  // Ensure local SQLite data directory exists
  const dir = path.dirname(env.db.sqlitePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  return knex({
    client: 'better-sqlite3',
    connection: {
      filename: env.db.sqlitePath,
    },
    useNullAsDefault: true,
    pool: {
      afterCreate: (conn: { pragma: (sql: string) => void }, done: (err: Error | null, conn: unknown) => void) => {
        try {
          conn.pragma('foreign_keys = ON');
          done(null, conn);
        } catch (err) {
          done(err as Error, conn);
        }
      },
    },
  });
}

export const db = createDbInstance();
