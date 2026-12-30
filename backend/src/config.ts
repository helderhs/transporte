export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

export interface Config {
  production: boolean;
  host: string;
  port: number;
  /** endereços de onde o jogo pode ser aberto (o primeiro vai no link de trocar a senha) */
  origins: string[];
  trustedProxy: string[] | false;
  /** sem ela, no desenvolvimento, os dados ficam na pasta `.data` (PGlite); com `DISABLE_OFFLINE`, o servidor nem liga */
  databaseUrl: string | null;
  dataDir: string;
  poolSize: number;
  sessionDays: number;
  /** contas que administram: criam mundos, pausam, aceleram e salvam */
  adminEmails: string[];
  /** no desenvolvimento a primeira conta criada já administra */
  firstIsAdmin: boolean;
  /** de quanto em quanto tempo cada mundo é gravado inteiro (os comandos são gravados na hora) */
  saveEvery: number;
  /** fuso do horário de funcionamento dos mundos */
  timezone: string;
  logLevel: string;
  smtp: SmtpConfig | null;
  /** o jogo pronto (`npm run build` do frontend), servido pelo próprio servidor quando existe */
  publicDir: string;
}

const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const number = (key: string, fallback: number, min: number, max: number) => {
    const v = Number(env[key]?.trim() || fallback);
    if (!Number.isFinite(v) || v < min || v > max) throw new Error(`${key} inválido: use um número entre ${min} e ${max}`);
    return v;
  };
  const flag = (key: string) => {
    const v = env[key]?.trim().toLowerCase() || 'false';
    if (v !== 'true' && v !== 'false') throw new Error(`${key} inválido: use true ou false`);
    return v === 'true';
  };
  const production = env.NODE_ENV === 'production';
  const origins = list(env.APP_ORIGIN || 'http://localhost:5181,http://127.0.0.1:5181').map((v) => new URL(v).origin);
  const databaseUrl = env.DATABASE_URL?.trim() || null;
  if (production && (!databaseUrl || !env.APP_ORIGIN)) throw new Error('Em produção, DATABASE_URL e APP_ORIGIN são obrigatórios');
  if (!databaseUrl && flag('DISABLE_OFFLINE')) throw new Error('DISABLE_OFFLINE está ligado e não há DATABASE_URL: preencha o endereço do PostgreSQL no .env, ou desligue a opção para guardar na pasta .data');

  const timezone = env.WORLD_TIMEZONE?.trim() || 'America/Sao_Paulo';
  // fuso escrito errado é melhor descobrir agora do que na hora de abrir um mundo
  new Intl.DateTimeFormat('pt-BR', { timeZone: timezone });

  const smtpHost = env.SMTP_HOST?.trim();
  const smtpPort = number('SMTP_PORT', 465, 1, 65535);
  return {
    production,
    host: env.HOST?.trim() || '127.0.0.1',
    port: number('PORT', 3002, 1, 65535),
    origins,
    trustedProxy: env.TRUSTED_PROXY?.trim() ? list(env.TRUSTED_PROXY) : false,
    databaseUrl,
    dataDir: env.DATA_DIR?.trim() || '.data',
    poolSize: number('DATABASE_POOL_SIZE', 8, 1, 50),
    sessionDays: number('SESSION_DAYS', 30, 1, 365),
    adminEmails: list(env.ADMIN_EMAILS).map((s) => s.toLowerCase()),
    firstIsAdmin: !production,
    saveEvery: number('SAVE_INTERVAL_MINUTES', 15, 0.1, 1440) * 60_000,
    timezone,
    logLevel: env.LOG_LEVEL?.trim() || 'info',
    smtp: smtpHost
      ? {
          host: smtpHost,
          port: smtpPort,
          secure: env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : smtpPort === 465,
          user: env.SMTP_USER?.trim() ?? '',
          pass: env.SMTP_PASS?.trim() ?? '',
          from: env.SMTP_FROM?.trim() || 'Kargo Lines <noreply@localhost>',
        }
      : null,
    publicDir: env.PUBLIC_DIR?.trim() || '../frontend/dist',
  };
}
