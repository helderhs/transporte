import { readConfig } from '../src/config';
import { openDatabase } from '../src/database/db';

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error('Uso: npm run admin -- pessoa@exemplo.com');
  process.exit(1);
}
const config = readConfig();
if (!config.databaseUrl) console.warn('Sem DATABASE_URL o banco é a pasta .data: pare o servidor antes de rodar isto.');
const db = await openDatabase(config);
const { rows } = await db.query<{ name: string }>("UPDATE users SET role = 'admin' WHERE email = $1 RETURNING name", [email]);
console.log(rows[0] ? `${rows[0].name} agora administra.` : 'Nenhuma conta com este e-mail.');
await db.close();
