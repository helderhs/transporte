// PM2: como o Kargo Lines roda no servidor. Um processo só: ele entrega as páginas e cuida dos mundos.
module.exports = {
  apps: [
    {
      name: 'kargo',
      cwd: './backend',
      // direto no node, e não por `npm run start`: o aviso para parar tem de chegar ao servidor, que aí grava os mundos
      script: 'dist/server.js',
      node_args: '--env-file=.env',
      // nunca mais de um: os mundos abertos ficam na memória dele
      exec_mode: 'fork',
      instances: 1,
      // tempo para gravar todos os mundos antes de ser encerrado à força (o normal do PM2 é 1,6 s)
      kill_timeout: 30000,
      env: { NODE_ENV: 'production' },
    },
  ],
};
