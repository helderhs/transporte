import { readConfig } from '../src/config';
import { openDatabase } from '../src/database/db';
import { migrate } from '../src/database/migrations';

const db = await openDatabase(readConfig());
const done = await migrate(db);
console.log(done.length ? `Aplicadas: ${done.join(', ')}` : 'O banco já estava em dia.');
await db.close();
