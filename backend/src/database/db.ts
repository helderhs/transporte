import { mkdirSync } from 'node:fs';
import pg from 'pg';
import type { Config } from '../config';

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  /** vários comandos de uma vez, sem parâmetros */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  transaction<T>(run: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** PostgreSQL de verdade: o que vale em produção. */
export function openPostgres(url: string, poolSize: number): Db {
  const pool = new pg.Pool({ connectionString: url, max: poolSize });
  // conexão parada que cai não pode derrubar o servidor: a próxima consulta abre outra
  pool.on('error', () => {});
  const wrap = (c: pg.Pool | pg.PoolClient): Queryable => ({
    query: async <T>(sql: string, params?: unknown[]) => ({ rows: (await c.query(sql, params)).rows as T[] }),
    exec: async (sql) => void (await c.query(sql)),
  });
  return {
    ...wrap(pool),
    async transaction(run) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await run(wrap(client));
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/** PostgreSQL dentro do próprio processo, para desenvolver e testar sem instalar nada. `dir` = null guarda só na memória. */
export async function openLocal(dir: string | null): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir) mkdirSync(dir, { recursive: true });
  const lite = await PGlite.create(dir ?? 'memory://');
  type Lite = Pick<typeof lite, 'query' | 'exec'>;
  const wrap = (c: Lite): Queryable => ({
    query: async <T>(sql: string, params?: unknown[]) => ({ rows: (await c.query<T>(sql, params)).rows }),
    exec: async (sql) => void (await c.exec(sql)),
  });
  return {
    ...wrap(lite),
    transaction: (run) => lite.transaction((tx) => run(wrap(tx as Lite))) as ReturnType<typeof run>,
    close: () => lite.close(),
  };
}

/** Por que o banco não abriu, em palavras de quem vai arrumar o `.env`. null = o erro é outro. */
export function databaseTrouble(err: unknown): string | null {
  const code = (err as { code?: string } | null)?.code;
  if (code === '28P01' || code === '28000') return 'O PostgreSQL recusou o usuário ou a senha. Confira o DATABASE_URL no .env.';
  if (code === '3D000') return 'O banco escrito no fim do DATABASE_URL não existe no PostgreSQL. Crie-o ou corrija o nome no .env.';
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'ETIMEDOUT') return 'O PostgreSQL não respondeu. Veja se ele está ligado e confira o endereço e a porta do DATABASE_URL no .env.';
  return null;
}

export const openDatabase = (c: Config): Promise<Db> => (c.databaseUrl ? Promise.resolve(openPostgres(c.databaseUrl, c.poolSize)) : openLocal(`${c.dataDir}/banco`));
