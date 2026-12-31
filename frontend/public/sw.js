// O mínimo para o jogo poder ser instalado como aplicativo. Não guarda nada: as páginas vêm sempre do servidor, porque a tela e o
// servidor precisam estar na mesma versão do motor do jogo.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
// alguns navegadores só instalam se houver alguém ouvindo; sem responder, cada pedido segue o caminho normal
self.addEventListener('fetch', () => {});
