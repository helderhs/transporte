import type { FastifyBaseLogger } from 'fastify';
import nodemailer from 'nodemailer';
import type { Config } from '../config';

/** Manda o link de trocar a senha. Sem servidor de e-mail configurado, no desenvolvimento, o link aparece no terminal. */
export async function sendResetEmail(config: Config, to: string, url: string, log: FastifyBaseLogger) {
  const { smtp } = config;
  if (!smtp) {
    if (config.production) log.warn('pedido de troca de senha sem SMTP configurado: nenhum e-mail saiu');
    else log.info(`link para trocar a senha: ${url}`);
    return;
  }
  const mail = nodemailer.createTransport({ host: smtp.host, port: smtp.port, secure: smtp.secure, auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined });
  await mail.sendMail({
    from: smtp.from,
    to,
    subject: 'Trocar a senha do Kargo Lines',
    text: `Recebemos um pedido para trocar a sua senha no Kargo Lines.\n\nAbra este link para escolher outra (vale por 1 hora):\n${url}\n\nSe não foi você, ignore este e-mail: a senha continua a mesma.`,
  });
}
