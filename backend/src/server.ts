import { buildApp } from './app';
import { readConfig, type Config } from './config';
import { databaseTrouble, openDatabase, type Db } from './database/db';
import { migrate } from './database/migrations';

/** Configuração ou banco errado: diz o que arrumar, em vez de despejar o erro inteiro. */
const giveUp = (text: string): never => {
  console.error(`\nO servidor não ligou. ${text}\n`);
  process.exit(1);
};

let config: Config;
try {
  config = readConfig();
} catch (err) {
  giveUp((err as Error).message);
  throw err;
}
let db: Db;
try {
  db = await openDatabase(config);
  await migrate(db);
} catch (err) {
  const text = databaseTrouble(err);
  if (text) giveUp(text);
  throw err;
}
if (config.adminEmails.length) await db.query("UPDATE users SET role = 'admin' WHERE email = ANY($1::text[]) AND role <> 'admin'", [config.adminEmails]);

const { app } = await buildApp({ db, config });
if (!config.databaseUrl) app.log.warn(`sem DATABASE_URL: os dados ficam em ${config.dataDir} (só para desenvolver)`);

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  app.log.info('gravando os mundos antes de parar');
  await app.close();
  await db.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

await app.listen({ host: config.host, port: config.port });
