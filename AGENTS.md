# Projeto: Kargo Lines (clone de OpenTTD no navegador)

> Instruções para agentes de código (Codex, Claude Code, Gemini...). Este é o arquivo canônico;
> `CLAUDE.md` e `GEMINI.md` apenas importam este (`@AGENTS.md`). Edite só aqui e mantenha-o atualizado
> quando a arquitetura ou as convenções mudarem.

- `frontend/` — **o projeto ativo**: React 18 + Three.js 3D (WebGL) + TypeScript + Vite. (A tentativa antiga em PixiJS 2D foi substituída pelo `frontend2` promovido para `frontend/`.)
- `client/` — tentativa antiga com Phaser (removida).
- Usuário escreve em português (pt-BR); textos de UI, comentários e respostas em pt-BR. Ele valoriza acabamento visual ("capriche").

Rodar: `cd frontend && npm run dev` (porta **5181**). `npm run build` faz typecheck (`tsc --noEmit`) + build. `?seed=123` na URL repete um mapa.

## Arquitetura (`frontend/src`)

```
engine/       módulos puros de simulação (alias @engine/* -> ./src/engine):
  core/       constants (MAP_SIZE=128 default; 3D usa MAP_SIZE_3D=416), rng, noise (Perlin/fbm), color
  world/      World (arrays tipados por tile + alturas por canto), generate (mapa procedural), industry (tabela `INDUSTRY`: produção, receitas, tiles e cores), construction
              (regras + custos, túnel/ponte multinível, fundações, estações/junção, pontos de passagem), terrain (regra de 1 nível),
              terraform (subir/baixar/nivelar), company (companhias dos jogadores e as cores), towns (crescimento + avaliação da prefeitura), pathfind, houses, names, types
  rail/       track.ts — 6 peças, Seg (com camada), railDragPath; graph.ts — nextSegs/prevSegs/trackZ (inclui túnel/ponte/depósito);
              route.ts — findRoute (Dijkstra só para frente, predicado de destino, bloqueio e custo extra opcionais);
              curve.ts — a curva exata do trilho (`trackCurve`, `segCurve`, `curveAt`), usada pelo desenho, pelos trens e pela faixa da rota
  sim/        Train (física, curvas, colisões), catalog (locomotivas/vagões/composições prontas), orders (ordens,
              condicionais, horário), orderEdit (editar/compartilhar ordens de qualquer veículo), accidents (colisões e
              passagens de nível), signals (bloco + pré-sinais), pbs (sinais de caminho), RoadVehicle (base: fila,
              ultrapassagem, cancela, pontes), CompanyVehicle (ônibus/caminhões: ordens, manutenção), vehicleKinds,
              eta (distância até a parada e `ArrivalClock`, o "chega em N dias")
  economy/    cargo.ts (tipos de carga, pagamento, Hold), Economy.ts (produção, captação, avaliação, carga/descarga)
scene/        renderização 3D em Three.js:
  dispose.ts  CHUNK_SIZE=32, TileBounds, markShared, disposeObject3D
  bake.ts     `bakeMeshes`: funde as malhas soltas de um chunk em uma por material (o que se mexe vai em `live`)
  instances.ts `InstancePool` (peça repetida no mapa inteiro num desenho só) e `FarScenery` (junta o cenário de chunks vizinhos distantes)
              e `LiveBatch` (cópias refeitas a cada quadro: veículos, gente, peças que giram)
  graphics.ts níveis de gráfico (`GRAPHICS`) e `AutoGraphics` (baixa um nível se ficar abaixo de 40 fps)
  daylight.ts a luz de cada horário (`Look`) e `Daylight`: o relógio do dia, que anda sempre, e a luz seguindo-o ou fixa, sempre com troca suave
  wind.ts     relógio do vento, `swayInWind` (material que balança) e `patchShader` (mudar um shader sem perder a sombra das nuvens)
  relief.ts   vista das alturas: grade dos tiles e cor por nível (`LEVEL_COLORS`), pintadas no shader do chão; perto dela as árvores encolhem (`hugGround`)
  ground.ts   `GroundCover`: capim, flores e juncos só em volta da câmera, em canteiros de 8×8 tiles
  life.ts     `WorldLife`: gente esperando nas estações, montes da carga que está esperando e pedestres nas calçadas
  spinners.ts cata-ventos, polias, a serra da madeireira, o cavalo de pau do poço e o fogo da refinaria, que se mexem; birds.ts: bandos de pássaros perto da câmera
  sky.ts      céu e a mesma cor de céu para reflexo e horizonte (`SKY_UNIFORMS`/`SKY_GLSL`)
  water.ts    rios, lagos e mar: uma malha, ondas por textura, espuma, brilho do sol
  smoke.ts    `SmokeSystem`: toda a fumaça num desenho instanciado
  textures.ts texturas procedurais PBR (terreno, pedra, brita, fachadas, telhas, halo de luz) e o atlas das ruas (`ROAD_COLS`: colunas de pista, calçada, faixa de pedestres, acostamento)
  terrain.ts  terreno contínuo em chunks 32x32, saia geológica, fundações, picking O(1) via raymarch (pickRay)
  clouds.ts   nuvens (flocos macios num desenho só) e a sombra delas em todo material iluminado (`enableCloudShadows`)
  strips.ts   StripBuilder: malha única feita de faixas ao longo de um caminho (base das ruas e dos trilhos)
  roads.ts    ruas: pista com faixas pintadas, esquinas arredondadas, calçada (cidade/parada) ou acostamento (campo)
  rails.ts    trilhos: lastro contínuo, boleto de aço + patim escuro, dormentes instanciados
  network.ts  monta ruas e trilhos de cada chunk e desenha passagens de nível, pontes multinível, túneis, estações, sinais, para-choques/postes instanciados
  livery.ts   a cor de cada companhia: `companyMaterial` (vértice `OWN` = cor da companhia) e `companyPaint` (para `Mesh` solto)
  fence.ts    cerca da ferrovia na cor do dono (`buildFences`): borda de fora da via, com versão de perto e de longe
  scenery.ts  árvores, plantações em fileiras, cercas vivas, casas com quintal e prédios em chunks 32x32 com InstancedMesh, geometrias e materiais compartilhados, 3 níveis de detalhe da vegetação (`setDetail`)
  industries.ts desenho de cada tile das indústrias (`industryDrawer`), em medidas a partir do meio do tile
  vehicles.ts modelos 3D de trens/vagões/ônibus/caminhões/carros: a classe `Kit` monta cada um com peças em 5 materiais (`paint`, `metal`, `light`, `cabin`, `beam`)
  fleet.ts    `FleetRenderer`: a frota inteira num desenho por tipo e material, com rodas e bielas girando de perto
  buildOverlay.ts ghost preview 3D sobre o relevo
  ghost.ts    `GhostModels`: a maquete da prévia (estação, depósito, garagem, paradas, portais do túnel) e as setas de entrada, feitas dos mesmos desenhos de `network.ts`
  routeOverlay.ts faixa animada com a rota do trem selecionado
  ride.ts     viajar com um veículo: `RideCamera` (na cabine ou por trás) e `TunnelInside` (o interior do túnel, só para quem está na cabine)
  minimap.ts  o mapa visto de cima, para o minimapa e o mapa grande: chão em imagem (`paintMinimap`, aceita só a área alterada), ruas e trilhos em linhas (`mapWays`) e `drawMap`, que desenha um quadro e devolve o que é clicável
  Scene3D.ts  orquestra cena, câmera, iluminação (Dia/Dourado/Noite), chunks incrementais (world.onTileChange), ferramentas, economia e UI
components/   Window (moldura das janelas: `Window`, `Section`, `Modal`), Directory (listas à direita: frota — com abas de trens e de rodoviários —, estações,
              cidades, indústrias), SidePanels (janelas de estação, cidade, indústria, depósito, garagem), VehiclePanel
              (comandos, ordens, horário), ConsistStrip (desenho lateral da composição), BuildDock (ferramentas + faixa de
              opções), MapView (a área do mapa: zoom na roda, arrasto, etiqueta e clique), Minimap (`MapView` no canto, gira com a câmera; botões de câmera, nomes e luz), WorldMap (mapa grande, `N`: legenda que filtra e o caminho de cada carga), TagCard (conteúdo da etiqueta), FirstSteps (roteiro "Primeiros passos"),
              Dialogs (menu, controles, novo mapa, carregamento), PhotoBar (barra do modo foto), RideBar (barra da viagem na cabine), SkyClock (hora e momento do dia — Amanhecer, Manhã, Tarde, Entardecer, Noite —, com o sol ou a lua andando no céu), icons (ícones próprios das ferramentas e a marca)
assets/fonts  Barlow 500/600/700 (licença OFL ao lado), servida junto com o jogo
prefs.ts      tamanho da interface, gráficos, luz, volume, cor da companhia, zoom do minimapa, primeiros passos e contador de FPS, guardados no localStorage
audio.ts      `GameAudio` / `Synth`: todo o som, sintetizado na hora com WebAudio (nenhum arquivo)
format.ts     dinheiro, datas e números em pt-BR
types.ts      tipos de estado entre Scene3D e React
App.tsx       monta a interface (empresa, relógio, listas, janelas, dock, avisos, diálogos)
```

A simulação (`engine/`) nunca sabe de Three.js ou React: expõe posição em coordenadas de tile + direção 0–7; `scene/` converte para 3D. Os chunks (`32×32`) permitem reconstruir só a área alterada (`flushDirtyChunks`) e fazer `disposeObject3D` seguro sem descartar geometrias/materiais marcados com `markShared`.

## Cena 3D: o que saber antes de mexer
- **Desenhos/CPU primeiro, triângulos depois.** Não crie `Mesh` solto por casa/árvore/veículo: use InstancedMesh por chunk (cenário) ou `LiveBatch` (o que se move). Vegetação troca de geometria por distância (`GRAPHICS.lod`, `updateDetail`); as copas têm ainda uma malha fina só colada na câmera (`setClose`) e, no nível 2, cada árvore vira uma copa só (`few`). As árvores são quase todos os triângulos do mapa: mexeu nelas, meça. Carros da cidade somem além de `CAR_VIEW_DIST`. Materiais do cenário são os mesmos em todos os chunks — não altere um pensando que é só daquele.
- **Peça nova de rede ou cenário**: solta no `props` do chunk ela é fundida por `bakeMeshes`; só o que muda durante o jogo (cancela, lente de sinal) fica de fora, em `live` ou instanciado. Peça igual espalhada pelo mapa (poste, para-choque) vai para um `InstancePool`.
- **Cenário distante**: no nível de detalhe 2, grupos de chunks vizinhos viram uma malha só (`FarScenery`). Mudou o cenário de um chunk por caminho novo? Chame `invalidate` dele, senão a versão distante fica velha.
- **Reconstrução em fila**: o que o jogador constrói refaz na hora (`flushDirtyChunks()`); o que muda sozinho (cidade crescendo) usa `lazy` e refaz uma parte por quadro (`drainRebuildQueue`), senão trava.
- **Uma área por lugar que mudou**: `flushDirtyChunks` refaz o retângulo que contém tudo o que foi tocado. Mudanças em lugares distantes (duas cidades crescendo no mesmo dia) pedem uma chamada cada; juntas, refaziam o mapa entre elas e travavam meio segundo.
- **Carregamento**: `scene.ready` resolve depois de compilar os shaders em paralelo (`warmUp`); a tela de carregamento espera por ele. Material criado depois disso compila no meio do jogo (uns 0,2 s parado); o que só aparece mais tarde precisa existir já nessa hora, mesmo vazio (fundações em `terrain.ts`, pedra do portal em `warmUp`).
- **Materiais por `tex`**: `networkMaterials(tex)` e `windowMaterials(tex)` são únicos no mapa; a luz (dia/noite) muda por eles.
- **Texturas em canvas 2D** precisam de `getContext('2d', { willReadFrequently: true })`: sem isso o Chrome às vezes perde o desenho antes de enviar à GPU e a parede sai preta.
- **Sombra**: `aimShadow` anda em passos de um texel (sem tremer) e some entre 120 e 185 de distância; daí para longe o passe não roda. As árvores projetam sombra com a geometria leve.
- **Farol**: `HEADLIGHT_BEAM_MAT` soma luz e a força de cada ponto está na cor do vértice (mancha no chão + facho). Lentes de sinal e faróis passam de 1 de propósito, para o bloom. Janela de trem e ônibus (`CABIN_MAT`) acende junto com as das casas.
- **Luz**: tudo o que muda com o horário está num `Look` (`daylight.ts`) e chega à cena por `applyLook`; leia `daylight.look`, nunca compare com o nome do horário. `setLighting(modo, true)` troca sem passagem (testes e fotos). No automático (padrão) manhã (4h–12h), tarde (12h–20h) e noite (20h–4h) duram **um minuto cada**, 3 minutos o dia, em qualquer velocidade do jogo, e param na pausa (`CYCLE`). A hora (`daylight.hour`, mostrada pelo `SkyClock` ao lado da data) não acompanha o calendário e **anda mesmo com a luz fixa** (só a aparência trava; o relógio avisa "Luz fixa" e um clique volta ao automático). A luz fixa não é gravada: todo carregamento começa no automático. O sol e a lua trocam de lugar no instante em que não há luz direta.
- **Vento**: material novo que balança usa `swayInWind`; shader novo num material iluminado entra por `patchShader`. A sombra não balança.
- **Capim e flores** (`ground.ts`): a cor vem do chão (`terrain.colorAt`), então areia, pedra e pátio ficam sem. Mudou o terreno por caminho novo? `ground.invalidate(área)`.
- **Gente e carga nas estações** (`life.ts`) são o `waiting` de verdade, não enfeite: não ponha carga fixa na plataforma em `network.ts`.
- **Gráficos**: `setGraphics` ('auto' | 'high' | 'medium' | 'low') muda resolução, suavização, sombra, bloom, capim e distância de detalhe. Efeito novo e caro entra em `GRAPHICS`.
- **Simulação em passos fixos**: `stepSim(dt)` com `SIM_STEP` 0,05 s (4× = vários passos por quadro). Tudo que altera o jogo entra ali; o desenho fica em `loop`.
- **Seleção**: `selectedKey` (`"t<id>"` trem, `"r<id>"` rodoviário). Ao remover um veículo chame `forget(key)`. Ordens sempre por `editOrders(ação)` (`OrderAction`), que já ajusta quem compartilha a lista.
- **Modelo de vagão** é ligado ao objeto `Car` (`carId`), não à posição na composição — ao inverter, os vagões não trocam de modelo. Mudou `carSprite` (vazio/cheio): `syncVehicle` troca o modelo.
- **Névoa** é proporcional à distância da câmera (`FOG_REF_DIST`); densidade fixa apaga a visão geral.
- **Letreiros**: a ordem em `buildLabels` é a prioridade quando dois se sobrepõem; o tamanho é estimado pelo texto (não medir no DOM a cada quadro). A etiqueta do cursor é movida direto no DOM (`placeCursorTag`), fora do estado React.
- **Letreiros são clicáveis** (`labelAt`): abrem a janela do lugar ou, ao escolher destino, viram ordem.
- **Desenho e movimento usam a mesma medida.** Trilho, trem e faixa da rota: tudo por `rail/curve.ts` (o trem se apoia em dois truques sobre a curva). Rua e veículos: `ROAD_HALF` e `TURN_INSET`, exportados por `RoadVehicle.ts`; não escreva larguras à mão em `scene/`. O rumo do veículo é o `yaw` exato de `pose()`/`poses()`, sem suavizar no desenho.
- **Vias que acabam na mesma borda** (duas diagonais em V no mesmo tile, sem continuação): `trackTangent` faz todas chegarem de frente para a borda, como num desvio, e só a peça que `leadsEdge` escolhe põe o para-choque e o fim do lastro. Acessório novo de fim de linha segue a mesma regra.
- **Tile sob o mouse** (`pickRay` em `terrain.ts`, por `aimCursor`): o raio desce até `surfaceZ`, a mesma altura em que a marca e a prévia são desenhadas. Com a câmera deitada ela fica dentro da caixa do mapa, então o raio começa nela, e não em `intersectBox` (que devolveria a saída da caixa). `aimCursor` roda a cada movimento do mouse e a cada quadro em que a câmera anda.
- **Vista das alturas** (`relief.ts`): o terreno desenhado é suavizado, então cor, grade e curva de nível saem das alturas da simulação (`uReliefMap`, os 4 cantos de cada tile, refeita em `terrain.updateArea`), com as mesmas duas faces de `surfaceZ`. É tudo uniform: ligada ou não, o custo por quadro é o mesmo e nada compila no meio do jogo. `updateRelief` recebe o mapa inteiro (`G`) e/ou a mancha em volta do mouse: força 1 (cores + árvores encolhidas) em `HEIGHT_TOOLS` (túnel, ponte, relevo), 0,5 (só grade e sombra das encostas) nas outras ferramentas. A cor pintada não recebe luz nem sombra e desconta o tone mapping, para ser igual à da legenda também à noite. Vegetação nova entra com `hugsGround` ou `swayInWind`, senão tampa o chão nessa vista.
- **Nuvens**: a camada inteira anda com o vento e se repete a cada `PERIOD`; a sombra é uma textura gerada da mesma disposição dos flocos, então mexer em `layoutPuffs` muda as duas. A sombra entra pelo `onBeforeCompile` do protótipo de `MeshStandardMaterial`: um material que defina o próprio `onBeforeCompile` deixa de recebê-la; shader próprio usa `CLOUD_UNIFORMS` + `CLOUD_GLSL` (como a água, em `water.ts`). Aparência por luz em `PRESETS[..].cloud`. As nuvens somem perto da câmera e afinam com ferramenta na mão.
- **Cerca da ferrovia** (`fence.ts`): discreta, a pedido do dono do projeto: mourões de madeira e só uma travessa fina na cor da companhia (de longe, uma fita um pouco mais larga, para a cor ainda se ler). cada peça oferece uma cerca de cada lado, e `Yard.outer` descarta o que cai dentro de outra via do mesmo dono ou entre duas paralelas; onde duas se cruzam, fecham em bico. Ela abre na passagem de nível, no túnel e na ponte e vira parapeito na estação. Um bloco depende de trilhos até uns 5 tiles além dele (`flushDirtyChunks` já conta com isso). Peça nova de ferrovia que mostre dono usa `companyPaint(w.railOwner[i])`; trocar a cor (`setCompanyColor`) não refaz malha.
- **Tile com rua ou trilho**: o terreno visível segue as duas faces planas de `surfaceZ` (`hasWay` em `terrain.ts`); com a altura média no meio, a grama furava a pista. Peças vizinhas da pista precisam ter **os mesmos vértices** na emenda, senão abre fresta em tile dobrado.
- Quantidade de cidades/indústrias cresce com o tamanho do mapa (`contentScale` em `generate.ts`).

## Interface: convenções
- **Tudo em `rem`**: o tamanho da interface (menu) muda só a fonte da raiz. Nada de `px` para texto ou largura de painel.
- **Texto**: 12 px só para rótulo curto sem acento no "i"; comum 14–15 px. Entre 12,5 e 13,5 px a Barlow 500 perde o pingo do "i" (por isso `--regular` vira 600 na interface pequena).
- **Painéis opacos**, sem `backdrop-filter`. Cor da placa da janela = assunto (`--rail`, `--train`, `--road`, `--town`, `--industry`); amarelo (`--accent`) só para ação e seleção; vermelho só para problema.
- **Janela à esquerda, lista à direita**: `visit(kind, id)` abre a janela **e** leva a câmera; `openPanel` só abre. `setList` troca a aba.
- **Diálogos** (`setDialog('menu' | 'help' | 'newmap' | 'map' | null)`) pausam o jogo e devolvem a velocidade ao fechar (o mapa não pausa). `Esc` desfaz uma coisa por vez (escolha de destino, ferramenta, janela); sem nada aberto, abre o menu.
- **Não há "desfazer"**, por decisão do dono do projeto: construiu errado, tem que demolir.
- **Modo foto** (`P`): a classe `photo` no `.app` esconde tudo menos a `PhotoBar`; a câmera desce quase até o chão. `savePhoto` baixa o PNG na resolução do nível de gráficos.
- **Viagem na cabine** (`ride(key)`; botão na frota e na janela do veículo, ou `C` com a janela aberta): a classe `riding` no `.app` esconde tudo menos a `RideBar`. Arrastar olha em volta, dois cliques voltam a olhar para a frente, `C` troca cabine e vista de trás, a roda aproxima na vista de trás, `Esc` sai. Os OrbitControls ficam desligados e quem manda na câmera é a `RideCamera`; mudança brusca de lugar (inverter, sair do depósito, acidente) vira passagem suave. Com o veículo guardado, a câmera espera do lado de fora do portão. No túnel, `TunnelInside` cobre a tela com a galeria e leva o "perto" da câmera até a saída, para o morro não passar na frente.
- **Mapas** (`MapView`, modos `follow` e `free`): no minimapa, arrastar leva a câmera (e o mapa fica parado enquanto isso); no mapa grande, arrastar move o próprio mapa. Clique passa por `mapGo`: abre a janela do que está ali, vira ordem quando se escolhe destino (`picking`: só estações respondem), e com ferramenta na mão só leva a câmera. O texto da etiqueta vem de `describe`, o mesmo do cursor na cena. Mudou rua ou trilho por caminho novo? Zere `minimapWays`. O mapa grande é o único diálogo que não pausa.
- **Som**: só nasce no primeiro clique/tecla (regra do navegador). Efeito: `audio.play('build')`; o que toca sozinho sai de `hear()` (trem mais próximo, cancela, noite). Volumes em `MIX`. O trem buzina ao partir (`horns`: quando anda de fato, depois de inverter ou de esperar o sinal) e ao chegar na passagem de nível (`crossingAhead`); a buzina vai mais longe que o resto do trem e tem um silêncio mínimo entre toques (`CALL_GAP`). Todo botão já faz clique (`onClickCapture` no `App`).
- **Salvar um arquivo com o jogo aberto** monta uma `Scene3D` nova sem recarregar a página (o estado do `App` fica). Preferência que a cena recebe depois de criada (volume, tamanho) precisa de `loading` nas dependências do efeito, que volta a `true` a cada montagem; sem isso a cena nova fica com o valor inicial.
- **Botão novo na barra** alarga a barra: confira as larguras em que ela encosta no minimapa (`@media` no fim do `styles.css`).
- **Primeiros passos**: cada passo se marca sozinho pelo estado do jogo (`ui.steps`); o botão chama `startStep(k)`. Fica no lugar das janelas, então some enquanto uma estiver aberta. Liga/desliga no menu.
- **Etiqueta do cursor** (`CursorTagData`): `lines` são linhas "rótulo + cargas" (embarca/recebe). Sem ferramenta, `inspectTag` mostra o que está sob o cursor.
- **Prévia de construção com lado** (`ghost.ts`): construção que tem direção mostra a maquete virada como vai ficar, com seta branca onde entra o trilho (verde = já ligado) e vermelha se não couber; a etiqueta do cursor desvia dela (`ghostExtent`). Construção nova com direção ganha uma linha em `MODELS` e um `models.push` em `updatePreview`.
- **Lado da estação**: `stationAxisFor` escolhe sozinho (trilho embaixo, trilho que chega, lado mais comprido do arrasto, linha paralela ao lado); `R` manda até trocar de ferramenta.
- **Alturas** (`G`, botão no minimapa ou no mapa grande): pinta também os mapas (`paintMinimap(..., heights)`) e mostra a legenda (`ReliefScale`), que fica junto da faixa da ferramenta. Nos textos é sempre "altura 3".
- **Túnel**: a ferramenta marca com seta as rampas em volta onde cabe um (`tunnelsNear`) e puxa para a mais próxima (`TUNNEL_SNAP`); a prévia mostra os dois portais e o caminho através do morro (`buried`). Prévia e clique usam o mesmo `tunnelPlan`.
- **Captação**: `showArea` pinta no chão a área atendida ao posicionar estação/parada e com a janela da estação aberta.
- **Chegada** ("Chega em N dias", na frota e na janela): vem do `ArrivalClock`, que mede a distância de poucos veículos por vez e estima pelo ritmo real; `null` = ainda não dá para dizer.
- **Avisos** com lugar (`toast(..., at)`) ganham o botão "Ver".
- Ação que apaga algo (novo mapa) fica no menu, com aviso, nunca ao lado dos botões de câmera.
- Nas telas: "Parada" = ponto de ônibus/carga, "Relevo" = terraplanagem.

## Convenções que não são óbvias

- **Coordenadas**: tile (x, y); tela isométrica com `sx=(x-y)*32, sy=(x+y)*16`. Dentro do tile, (u, v) ∈ [0,1].
- **Bordas** `NE=0 (y-1), SE=1 (x+1), SW=2 (y+1), NW=3 (x-1)`; mover "pela borda e" = mover na direção e. `opposite(e)=(e+2)&3`.
- **Peças de trilho** (bits em `world.track`): X(NW–SE), Y(NE–SW), UPPER(NE–NW), LOWER(SE–SW), LEFT(SW–NW), RIGHT(NE–SE). `PIECE_EDGES[p]=[e0,e1]`.
- **Estrada**: `world.road` = máscara de bordas. Ligação válida só se **as duas pontas** têm o braço → use `world.roadLink(x,y,e)` (também exclui garagens).
- **Dono**: `world.railOwner[i]` = id da companhia do trilho (0 = sem trilho), gravado por toda obra ferroviária com `world.player` e zerado por `clearTrack`. O jogo será multijogador: cada um só mexe na **própria ferrovia**, e **estrada é de todos** (sem dono e sem cerca). Por enquanto é só aparência; o bloqueio vem com o servidor.
- **Sinais**: `world.signal` 2 bits por peça: 0 nenhum, 1 duas vias, 2 mão única e0→e1, 3 mão única e1→e0; `world.signalType` 3 bits por peça: 0 bloco, 1 entrada, 2 saída, 3 combo, 4 caminho (PBS). Manter `world.signalTiles` via `setSignal/clearSignals`.
- **Direção de veículo 0–7**: 0=↘ (+x), 1=↓, 2=↙ (+y), 3=←, 4=↖, 5=↑, 6=↗, 7=→.
- **objData** depende do `obj`: casa → id em HOUSES; árvores → `count | group<<3`; indústria → índice em INDUSTRY_TILE_KEYS; estação → eixo; RoadStop → `kind(0 ônibus,1 carga) | axis<<1`; Depot → id em `world.depots`; RailDepot/Waypoint/Tunnel/BridgeHead → id na lista respectiva.
- `world.stations` guarda estações de trem **e** pontos rodoviários. Uma estação pode misturar plataformas e pontos (junção encostada ou Ctrl+clique, `STATION_SPREAD` 12): o tipo de cada parte vem do **tile** (`Obj.Station` / `Obj.RoadStop`), não de `st.kind` (que é só o tipo "principal"). Ids estáveis: remover marca `removed`.
- Toda mudança de tile chama `world.touch(x,y)` → Game marca dirty → `renderer.refreshTile` (refaz o tile e vizinhos).
- Preços em `construction.ts` (`COST`). Moeda R$.

## Relevo (modelo do OpenTTD)
- `world.heights`: altura por **canto**, grade (N+1)², `HEIGHT_PX = 8` px por nível. Cantos vizinhos (inclusive diagonal) diferem ≤ 1 → cada tile tem cantos em {base, base+1}. `slopeMask` bits 1=N 2=E 4=S 8=W. Mar/rio/lagos sempre nível 0.
- Tile desenhado como 2 triângulos planos: diagonal N–S se hN === hS, senão E–W. `World.surfaceZ` usa a **mesma** divisão (vale para veículos, árvores, overlay, picking). Mudou um, mude o outro (`gfx/slopes.ts`).
- **Fundações** (`world.foundation`): tile inclinado nivelado no canto mais alto. `tileCorners` = superfície (com fundação: tudo no alto) — use para construir/andar/desenhar; `terrainCorners` = terreno real (desenho dos muros `found.<mask>`, terraplanagem). Só dá fundação se as bordas usadas já estão no alto (`edgesAtTop`), para não quebrar a ligação com o vizinho. Estações, depósitos, garagens, casas, trilhos e estradas usam fundação automaticamente; pontos de ônibus não. Demolir deixa o tile sem fundação.
- **Regra única para trilho e estrada**: cada borda por onde a peça/braço sai precisa estar nivelada (`edgeLevel >= 0`, na superfície). Isso dá rampas retas e curvas só onde o terreno permite.
- **Terraplanagem** (`terraform.ts`): `planHeights` aplica as alturas pedidas e ajusta os vizinhos em cascata (regra de 1 nível); recusa tiles com construção, água, fundação, sob ponte ou sobre túnel. Ferramenta `T`: clique = canto mais próximo, arrasto = área; "nivelar" usa a altura do canto inicial.
- Picking (`Renderer.screenToTile`) anda pelo raio de visão de cima para baixo — não use `worldToTile` direto para o mouse.
- **Ponte rodoviária**: `Bridge.kind = 'road'`; cabeceiras com estrada no eixo. Veículos atravessam via `roadBridgeInward`/`roadNeighbor` (as buscas de rota também) e andam em `onBridge` nos tiles do meio; altura por `RoadVehicle.zAt`.
- **Túnel/ponte ferroviários**: `Obj.Tunnel`/`Obj.BridgeHead` nas pontas (objData = id), `world.tunnelAt`/`bridgeAt` nos tiles do meio. Túnel: entre duas rampas opostas na mesma base, terreno do meio ≥ base+1. Ponte: cabeceiras planas na mesma base, tabuleiro em base+1, meio com altura ≤ base. Trens percorrem o meio em trechos virtuais `layer` 1 (túnel, invisível) / 2 (ponte); a borda "para dentro" vem de `structureInward`. Ocupação/blocos usam chave (tile, peça, camada).

## Carga (economy/)
- Cargas (`CARGO`, 17): cada uma tem um `group` (`people`, `raw`, `product`), que separa as abas das lojas. Indústrias (`INDUSTRY`, em `world/industry.ts`, 17): `digs` (tira da terra por mês), `recipes` (transforma; `needs` com dois itens = precisa dos dois, como a siderúrgica; duas receitas = alternativas, como a fábrica) ou `burns` (só consome). `INDUSTRY_PRODUCES`/`INDUSTRY_ACCEPTS` e `cargoRoute(c)` (de onde sai, para onde vai) são derivados da tabela. Em cada `Industry`: `out[c]` (feito/levado, mês atual e passado), `stock[c]` (ingrediente guardado), `got[c]` (total recebido). A cidade compra o que está em `ACCEPT_POP` (moradores mínimos na captação).
- **Crescimento por entregas** (`towns.ts`): `GROWTH_CARGO` diz quanto cada produto apressa a cidade (cimento 1, os outros 0,25), com efeito cheio em `GROWTH_FULL` unidades/mês; `Town.got`/`gotLast` guardam o que chegou.
- **Carga ou indústria nova**: `economia.md` (na raiz) mostra ao dono do projeto só o desenho das cadeias (sem tabelas nem explicação, a pedido dele); mantenha em dia. No código: a linha em `CARGO` e a entrada em `INDUSTRY` (nome, produção ou receitas, quantas, `near`, tiles do `layout`, cores do pátio e do minimapa); o desenho de cada chave do `layout` em `scene/industries.ts`; `CARGO_WEIGHT`, um vagão que a leve (`CAR_SPECS`) e `TRAIN_PRESETS`; `ROAD_VEHICLE_SPEC`; `OPEN_CARGO` se ela viaja à vista; `wagon`/`truckBody` em `vehicles.ts`; `PILES` em `life.ts`; `ConsistStrip`. O TypeScript cobra quase todas. Lojas, painéis, listas, etiquetas, terreno e minimapa saem sozinhos das tabelas.
- Estação: `st.cargo[c]` = espera, `rating` 0..255, `enabled` (só recebe carga depois que um veículo daquela carga passou — `Economy.visit`). `st.catch` = captação (raio 4 trem, 3 pontos), recalculada a cada 5 dias ou via `eco.invalidate`.
- Produção a cada 3 dias; indústria distribui entre estações que a captam, proporcional à avaliação. Pagamento = qtd × taxa × distância (entre estação de origem e destino) × fator de tempo (fórmula do OpenTTD).
- Veículo = lista de `Hold` (um por vagão). Na parada: `eco.unload` (só o que a estação aceita; o resto fica a bordo), depois carrega aos poucos (`eco.load`, que também mantém a visita "viva"). Trem com `fullLoad` espera encher se a estação `supplies` aquela carga. Coal/grain têm sprite vazio (`wagon_coal_e`, `wagon_grain_e`).
- `Game.eco` é tickado com `dayAcc`; linhas de demonstração já começam com carga habilitada e um pouco esperando.

## Trem (sim/Train.ts)
`segs` = trechos ocupados (fim → frente), `head` = distância da cabeça desde o início de `segs[0]`, `ahead` = trechos planejados (lookahead ~4.5 tiles). Para em fim de plataforma, em sinal vermelho (antes da peça do sinal) e inverte em fim de linha. Após qualquer construção ou mudança de ordens, `t.replan(world)` (mantém o trecho já reservado por PBS).

**Composição** (`sim/catalog.ts`): `t.consist: Car[]` da frente para trás; cada `Car` = modelo (`CAR_SPECS`: 5 locomotivas, 7 vagões), carga, `hold`, `flip` (vagão desenhado de costas), compra/preço (revenda deprecia). Vagões reformáveis (`refitCar`, ex.: passageiros↔correio). Depois de mexer: `refreshConsist()` (recalcula holds, potência, peso vazio, velocidade máx.) e `fitInDepot`. Só se mexe com o trem **parado dentro do depósito**. **Trens só nascem no depósito** (como no OpenTTD): `trainInDepot`; `TRAIN_PRESETS` = composições prontas. **Inverter** (`reverse()`): como no OpenTTD, a locomotiva passa para a nova frente e continua puxando; os vagões ficam onde estão, só com `flip` trocado (com uma locomotiva em cada ponta, nada muda de lugar). A troca leva `SWAP_TIME` ainda no estado `turn`: `poses()` encolhe a locomotiva numa ponta, desliza os vagões e a faz crescer na outra (`scale`), e a cena solta o vapor. Fumaça e som saem da locomotiva (`leadEngine`), nunca de `consist[0]`.
**Física**: força = potência·K/velocidade − atrito − rampa (soma do peso de cada veículo × inclinação sob ele); nunca para de vez numa subida (rasteja). **Curvas**: limite pela mudança de rumo entre trechos (45° suave, dois 45° seguidos = 90° fechado, 90° de uma vez é o pior); diagonal longa é reta. **Colisões**: `findCollisions` (centros dos veículos a < 0,36 na mesma camada) → `state 'crashed'`, destroços somem em `CRASH_TIME`. Sem sinais, trens na mesma linha batem (intencional). Passagens de nível: `closedCrossings` (trem a ≤ 2,5 tiles) fecham a cancela; veículo parado nela quando o trem chega é destruído.

**Sinais**: `signalRed` (bloco ocupado — inclui reservas PBS de outros —; entrada/combo também vermelho se todas as saídas do bloco estão vermelhas). Rotas penalizam sinais vermelhos e são recalculadas ao passar por uma entrada (escolhe plataforma livre). **PBS** (`pbs.ts`): ao planejar um sinal de caminho o trem reserva (`w.reservations` chave (tile,peça,camada) → id) um caminho livre até o próximo sinal virado para ele, o fim da plataforma de destino (que precisa estar livre inteira), o portão do depósito ou fim de linha; peças que se cruzam no mesmo tile conflitam (`overlapKeys`; diagonais paralelas não). Sem caminho: `t.pbsWait` (espera, tenta de novo a cada 0,4 s). Reservas são liberadas quando a cauda passa, ao inverter, vender ou bater.

**Ordens** (`sim/orders.ts`; `t.orders: Order[]`, `t.cur`): `{ kind: station|depot|waypoint|jump, target, load, unload, via?, wait?, travel?, cond?, cmp?, value? }`, percorridas em ciclo. Avançar sempre com `nextOrder` (resolve condicionais `jump`: target = índice da ordem; variáveis carga %, confiabilidade, revisão vencida, sempre). "via" e ponto de passagem: passa sem parar e avança quando a frente chega (`passWaypoint`). **Compartilhadas** = o mesmo array em vários veículos (`Game.sharers` ajusta `cur` de todos). **Horário**: `ttArrive/ttCanDepart/ttDepart` (espera mínima, atraso `lateness`; adiantado espera na estação; `autofill` grava os tempos reais). Com ordens o trem é "non-stop": só para na estação da ordem atual (`isStopSeg`) e usa `leftStation` para não parar de novo na plataforma de onde acabou de sair. Ordem de depósito: `{ kind: 'depot', target: depotId }` (`kind: 'station'` nas demais; o campo é `target`). Nas bifurcações `plan()` segue `t.route` (de `findRoute`, com predicado `goalTest(w, goal)`); se não houver caminho, `t.lost = true` e escolhe ao acaso. Ao sair da estação, `shouldReverseForRoute` inverte o trem se o destino só é alcançável pelo outro lado. "Descarregar tudo" deixa a carga não aceita na estação (transferência, sem pagamento). Sem ordens: comportamento antigo (para em toda estação, bifurcação aleatória, `fullLoad` opcional). Linhas de demonstração já nascem com ordens. UI: `OrdersPanel` (adicionar estação clicando no mapa = `setOrderPick`), botão "Inverter" = `reverseTrain`.

**Depósito ferroviário** (`Obj.RailDepot`, objData = id em `world.railDepots`, `dir` = borda do portão, trilho = peça do eixo). Por dentro o trem anda em trechos virtuais `layer` 3 (`LAYER_DEPOT`, invisíveis, `depotChain`). `nextSegs(w, s, depotTarget)` só deixa entrar pelo portão o trem cujo destino é aquele depósito; pelo fundo nunca. Trem comprado (`trainInDepot`) nasce `stopped` dentro. **Manutenção**: `Train.daily` (1×/dia) desgasta `reliability` 0,2%/dia; abaixo de 85 pode quebrar (`state 'broken'`); vencido `serviceInterval` (150 d) procura o depósito alcançável mais próximo (`serviceDepot`). Em `enterDepot` vira `state 'service'`, zera desgaste, cobra `COST.service` e depois inverte para sair. Eventos vão por `t.notices` → `Game.drainNotices` (toast/fumaça/cobrança). O gerador põe um depósito atrás de cada estação das linhas de demonstração (`depotFits`).

**Ônibus/caminhões**: `CompanyVehicle` (ordens: station/depot(garagem)/jump, via, horário; vazio = rota automática). Confiabilidade/quebras/revisão iguais aos trens, na garagem (`reachableDepots`, entra no tile da garagem só quando é o destino — `linkTo`). `RoadVehicle.drive`: velocidade com aceleração, fila atrás do veículo da mesma faixa (`Game.trafficIndex` por tile/camada), ultrapassagem em reta sem cruzamentos e sem contramão por 3 tiles (`laneShift`), espera na cancela, depois de 9 s travado passa "por cima" (anti-impasse). A API de ordens do `Game` é genérica por chave de veículo: `"t<id>"` trem, `"r<id>"` rodoviário.

**Pontos de passagem** (`Obj.Waypoint`, `world.waypoints`): trilho reto, modo da ferramenta Estação. **Estações**: arrastar retângulo = várias plataformas lado a lado (uma estação).

## Cidades (world/towns.ts)
`Town` ganha `rating` (−1000..1000, começa 500), `growIn`, `funded`, `served`, `built`, `baseRadius` (`initTown`). `Game.tickTowns` (1×/dia): conta estações atendidas (veículo nos últimos 20 dias) no mês; a cada `growthInterval` dias `growTown` constrói casa ao lado de rua (fundação se precisar), prolonga ponta de rua / abre travessa em grade de 4, ou adensa o centro. Avaliação: +12/estação atendida por mês (sem estações volta devagar a 500), −80 por casa demolida, −18 por tile de árvores derrubado na área (`townZone`). Abaixo de −200 a prefeitura recusa estações; abaixo de −400, demolir casas. Ações: campanha publicitária e financiar construções (`TownPanel`; clique numa casa/rua da cidade).

## Armadilhas já encontradas (não repetir)
- **Chão em duas camadas por chunk** (terreno base, depois estrada/trilho/costa) + sprites de chão com 1px de sobra. Misturar na mesma camada gera linhas verdes entre tiles de rua.
- **Underlay** de losangos com a cor média do terreno por baixo de cada chunk esconde frestas no zoom afastado (mipmaps).
- Zoom suave: calcule o ponto sob o cursor a partir de `cam`, não de `renderer.screenToWorld` (transform do frame anterior puxava a câmera de volta).
- CSS: classes genéricas colidem (`.info` do painel × etiqueta do cursor). Use prefixos (`tag-info`).
- `CompanyVehicle.pickExit`: ao entrar no tile do ponto de destino, seguir reto (a BFS começa nos vizinhos e não acha o próprio tile).
- Sem `React.StrictMode` (a engine Pixi é montada uma vez em `game.mount`).
- Versões de pacotes fixas no package.json (pixi.js 8.6.6, react 18.3.1, lucide-react 0.468 — confira se um ícone existe antes de usar).
- Sombreamento de encosta forte/esbranquiçado parece "painéis de vidro" verticais (dobras N–S alinhadas). Mantenha sutil e em tons de verde; o gerador remove lombadas de 1 canto (`despeckle`).
- Scripts de teste que convertem tile→tela precisam somar a altura (`surfaceZ * 8`), senão clicam no tile errado em morros.
- Testes com vários trens na mesma linha **precisam de sinais** — sem eles os trens batem (colisões são reais).
- Mudou a composição/ordem do trem? Use os helpers (`refreshConsist`, `nextOrder`) — não mexa em `holds`/`cur` direto.

- Se a tela ficar vazia depois de gravar arquivos em lote, o Vite pode ter guardado uma versão vazia do módulo: salve o arquivo de novo.

## Como validar mudanças
- `npx tsc --noEmit` sempre.
- Em dev existe `window.__scene` (a `Scene3D`, ver `App.tsx`); pronto quando ela existe e `.loading` sumiu. Testes visuais/funcionais têm sido feitos com **puppeteer-core** usando o Chrome instalado (`C:\Program Files\Google\Chrome\Application\chrome.exe`), rodando scripts fora do repo que tiram screenshots, chamam `__scene.stepSim(0.05)` em loop para acelerar a simulação e clicam no mapa projetando o tile com `__scene.camera`. Para comparar desempenho, meça as duas versões uma logo após a outra (o valor absoluto varia com a carga da GPU). Custo da simulação: ~0,5 ms por passo. `import('/src/...')` dentro do `page.evaluate` dá acesso aos módulos da engine (mesma instância do app).
- Mudou o mundo por script de teste (`applyRoad`, `buildBridge`...)? Chame `__scene.flushDirtyChunks(true)`; quem faz isso no jogo são as ferramentas.
- Invariante útil para sinais: dois trens nunca ocupam a mesma (tile, peça) quando há sinais.

## Estado / próximos passos possíveis
Feito: montagem de trens no depósito (5 locomotivas, 7 vagões, composições prontas), física por potência/peso, limite em curvas, colisões e acidentes, pré-sinais e sinais de caminho (PBS), estações com várias plataformas e junção (Ctrl), pontos de passagem, ordens compartilhadas/condicionais/via/horário, fila e ultrapassagem rodoviária, cancelas, pontes rodoviárias, manutenção de ônibus/caminhões, terraplanagem, fundações, crescimento das cidades e avaliação da prefeitura, depósito ferroviário (manutenção automática, confiabilidade e quebras, ordem "ir para o depósito"), ordens para ônibus/caminhões, ordens de trem com pathfinding até a estação (carga completa / descarregar tudo / não carregar, inverter sentido), carga e descarga estilo OpenTTD (5 cargas, captação, avaliação, pagamento por distância/tempo, carga completa, janela da estação, fábrica), mapa procedural com relevo (rio, mar, cidades em platô, indústrias, plantações), trilhos estilo OpenTTD subindo rampas, túneis e pontes ferroviárias, estações, trens (vapor/diesel, perdem velocidade na subida), sinais de bloco, estradas, pontos de ônibus/carga, garagens com compra de veículos e rota automática, minimapa com relevo, painel de veículos.
Atalhos: 1 trilhos, 2 sinais, 3 ponte, 4 túnel, 5 estação, 6 depósito ferroviário, 7 estrada, 8 parada, 9 garagem, T relevo, Delete/B demolir, H mover, P modo foto, C cabine do veículo aberto, G alturas do terreno, N mapa grande, M som, Esc menu, ? controles. Ctrl+clique junta estações. Clique (Mover) num trem/ônibus/caminhão abre a janela dele (`vehicleAt` → `selectVehicle`); numa indústria ou cidade, o painel correspondente.
Existia na versão 2D e ainda não foi refeito no 3D: montar trem vagão a vagão no depósito (hoje só composições prontas) e juntar estações com Ctrl. Onde este arquivo cita `Game`, `Renderer` ou `gfx/`, leia `Scene3D` e `scene/`.
Falta: salvar/carregar, finanças (custo de operação, empréstimo, balanço), modelos de veículo por ano/envelhecimento/substituição automática, túneis rodoviários, bondes, tipos de trilho (eletrificado), navios, aviões, mais cadeias de indústria, concorrentes, gráficos e jornal.
