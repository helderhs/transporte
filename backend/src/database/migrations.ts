import type { Db } from './db';

/** Cada mudança do banco, em ordem. Uma que já foi para produção não se edita: acrescente outra no fim. */
const MIGRATIONS: { id: string; sql: string }[] = [
  {
    id: '001_inicio',
    sql: `
      CREATE TABLE users (
        id uuid PRIMARY KEY,
        name text NOT NULL,
        email text NOT NULL,
        password_hash text NOT NULL,
        role text NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'admin')),
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX users_email ON users (email);
      CREATE UNIQUE INDEX users_name ON users (lower(name));

      CREATE TABLE sessions (
        token_hash text PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
        expires_at timestamptz NOT NULL
      );
      CREATE INDEX sessions_user ON sessions (user_id);

      CREATE TABLE password_resets (
        token_hash text PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
        expires_at timestamptz NOT NULL
      );

      -- open_minute e close_minute: minutos desde a meia-noite; iguais = aberto o dia inteiro
      CREATE TABLE worlds (
        id uuid PRIMARY KEY,
        name text NOT NULL,
        seed integer NOT NULL,
        settings jsonb NOT NULL,
        max_players integer NOT NULL,
        open_minute integer NOT NULL DEFAULT 0 CHECK (open_minute BETWEEN 0 AND 1439),
        close_minute integer NOT NULL DEFAULT 0 CHECK (close_minute BETWEEN 0 AND 1439),
        runs_empty boolean NOT NULL DEFAULT false,
        speed integer NOT NULL DEFAULT 1,
        tick bigint NOT NULL DEFAULT 0,
        day double precision NOT NULL DEFAULT 0,
        saved_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX worlds_name ON worlds (lower(name));

      CREATE TABLE world_players (
        world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
        company integer NOT NULL,
        joined_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (world_id, user_id),
        UNIQUE (world_id, company)
      );

      -- o mundo inteiro, comprimido, como estava depois do comando seq
      CREATE TABLE world_snapshots (
        world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE,
        seq bigint NOT NULL,
        tick bigint NOT NULL,
        data bytea NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (world_id, seq)
      );

      -- cada comando aceito: a última gravação mais estes devolvem o mundo como estava
      CREATE TABLE world_commands (
        world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE,
        seq bigint NOT NULL,
        tick bigint NOT NULL,
        company integer NOT NULL,
        payload jsonb NOT NULL,
        PRIMARY KEY (world_id, seq)
      );
    `,
  },
  {
    id: '002_chat',
    sql: `
      -- as últimas falas do chat de cada mundo; at: ms desde 1970
      CREATE TABLE world_chat (
        world_id uuid NOT NULL REFERENCES worlds ON DELETE CASCADE,
        at bigint NOT NULL,
        company integer NOT NULL,
        body text NOT NULL,
        PRIMARY KEY (world_id, at)
      );
    `,
  },
  {
    id: '003_visto',
    sql: `
      -- a última vez que o jogador esteve neste mundo; nulo = não voltou desde que isto passou a ser anotado
      ALTER TABLE world_players ADD COLUMN last_seen timestamptz;
    `,
  },
];

export async function migrate(db: Db): Promise<string[]> {
  await db.exec('CREATE TABLE IF NOT EXISTS migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const { rows } = await db.query<{ id: string }>('SELECT id FROM migrations');
  const done = new Set(rows.map((r) => r.id));
  const now: string[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    await db.transaction(async (q) => {
      await q.exec(m.sql);
      await q.query('INSERT INTO migrations (id) VALUES ($1)', [m.id]);
    });
    now.push(m.id);
  }
  return now;
}
