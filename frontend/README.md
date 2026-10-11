# Ferrovias — protótipo de frontend

Protótipo de layout de um jogo estilo OpenTTD em **React + PixiJS (WebGL) + TypeScript**.
Serve para validar o visual e a sensação da engine antes de terminá-la.

```bash
npm install
npm run dev        # http://localhost:5180
npm run build      # build de produção em dist/
```

Use `?seed=123` na URL para repetir um mapa específico (a seed atual aparece no console).

## Controles

| Ação | Como |
| --- | --- |
| Mover a câmera | ferramenta Mover (H), botão direito, WASD/setas, ou o minimapa |
| Zoom | roda do mouse, `+` / `-` |
| Trilhos | `1` — arraste no eixo para retas, ou na horizontal/vertical da tela para diagonais. Sobem rampas retas |
| Sinais | `2` — escolha o tipo (bloco, entrada, saída, combo, caminho) e clique num trilho reto; cliques alternam duas vias → mão única → inverter → remover |
| Ponte | `3` — ferroviária ou rodoviária; arraste de uma cabeceira plana até outra na mesma altura (vão até 16 tiles) |
| Túnel | `4` — clique na base de uma encosta; atravessa até a encosta oposta na mesma altura |
| Estação | `5` — arraste um retângulo (várias plataformas lado a lado); `R` gira; modo "Passagem" cria pontos de passagem |
| Juntar estação | Ctrl + clique — junta a plataforma/ponto a uma estação a até 8 tiles |
| Depósito ferroviário | `6` — clique nele para comprar e montar trens (é o único jeito de ter trens) |
| Estrada | `7` — arraste no eixo; conecta às ruas e cruza trilho reto |
| Ponto | `8` — ponto de ônibus ou terminal de carga numa rua reta e plana |
| Garagem | `9` — ao lado de uma estrada; clique nela (ferramenta Mover) para comprar veículos |
| Terreno | `T` — subir/baixar o canto mais próximo (ou uma área arrastando), nivelar |
| Demolir | Delete / `B` — clique ou arraste uma área |
| Cidade | clique numa casa ou rua da cidade (ferramenta Mover) |
| Pausar | Espaço |

## Trens: depósito, composição e física

Como no OpenTTD, trens só são comprados no depósito ferroviário: uma composição pronta, ou uma locomotiva
(5 modelos, do vapor Mogul ao Diesel Expresso e a automotriz) à qual se engatam vagões (passageiros/correio,
gôndola de carvão/grãos, fechado de mercadorias/grãos/correio). Vagões podem ser reformados para outra carga.
Só dá para mexer com o trem parado lá dentro. A velocidade depende da potência e do peso (trem carregado sobe
devagar), curvas fechadas limitam a velocidade e trens sem sinais podem bater — os destroços somem depois de
alguns segundos. Na passagem de nível a cancela fecha e os carros esperam.

Manutenção: a confiabilidade cai com o tempo e o trem pode quebrar; a cada 150 dias ele vai sozinho ao depósito
mais próximo para a revisão. O mesmo vale para ônibus e caminhões, na garagem.

## Sinais

- **Bloco**: o trem só entra no trecho até o próximo sinal se estiver livre.
- **Entrada / saída / combo** (pré-sinais): a entrada só abre se alguma saída do bloco à frente estiver verde —
  o trem espera fora do pátio até ter plataforma livre e escolhe a plataforma com saída verde.
- **Caminho (PBS)**: o trem reserva só o caminho que vai usar (aparece em azul com a ferramenta de sinais);
  vários trens cruzam o mesmo bloco se os caminhos não se tocam, e cada um pega uma plataforma livre.

## Ordens

A janela de ordens (lista de veículos → botão de ordens) tem: destinos (estação, ponto de passagem, depósito /
garagem), opções de carga e descarga, "via" (passa direto), ordens **condicionais** (saltar para outra ordem
conforme carga, confiabilidade ou revisão), **horário** (tempo de espera na estação, tempos de viagem
auto-preenchidos, atraso/adiantamento) e ordens **compartilhadas** ou copiadas de outro veículo.

## Carga

Como no OpenTTD: indústrias produzem (mina → carvão, fazenda → grãos, fábrica → mercadorias),
casas geram passageiros e correio. Cada estação capta o que está a até 4 tiles (pontos: 3) e só
começa a receber uma carga depois que um veículo daquela carga passa por lá. Na parada o veículo
descarrega o que a estação aceita (pagamento por distância e tempo de viagem) e carrega o que
estiver esperando.

## Relevo e terreno

Cada canto de tile tem uma altura e cantos vizinhos diferem no máximo 1 nível. Trilhos e estradas só saem por
bordas niveladas. A ferramenta Terreno sobe, baixa e nivela (os vizinhos acompanham). Em encosta, estações,
depósitos, casas, trilhos e estradas ganham **fundação** (o tile é nivelado no alto, com muro de pedra) quando as
bordas usadas já estão no nível de cima.

## Cidades

As cidades crescem sozinhas — casas novas, ruas novas, prédios maiores no centro — e bem mais rápido quando
são atendidas pela companhia. A prefeitura avalia a companhia: demolir casas e derrubar árvores na cidade
derruba a nota; bom serviço a sobe. Com nota muito baixa a prefeitura recusa estações. Na janela da cidade há
as ações "campanha publicitária" e "financiar construções".

## Ônibus e caminhões

Sem ordens, cada veículo faz uma rota automática pelos pontos alcançáveis. Eles fazem fila atrás de quem está
parado, ultrapassam os mais lentos em retas livres, esperam a cancela e atravessam pontes rodoviárias.

## Estrutura

```
src/
  engine/
    core/       constantes isométricas, RNG, noise, cores
    world/      estado do mapa (arrays tipados), gerador, regras de construção, A*
    rail/       peças de trilho (X, Y, 4 diagonais), arrasto estilo OpenTTD
    sim/        trens (segue trilhos, para em estações, inverte no fim) e carros
    gfx/        sprites procedurais pintados em canvas e empacotados num atlas
    render/     cena Pixi (chunks de chão, objetos ordenados por profundidade, efeitos)
    assets/     manifesto de sprites — onde se troca procedural por PNG
    Game.ts     orquestra loop, entrada, ferramentas e a ponte com a UI
  ui/           componentes React (barra superior, ferramentas, minimapa, trens...)
  store.ts      estado compartilhado engine <-> React (zustand)
```

A simulação não sabe nada de imagens: ela só expõe posições e direções (0–7),
e o renderizador pede sprites por chave (`veh.steam.3`, `house.12`...).

## Trocando sprites por imagens

Edite `src/engine/assets/manifest.ts` e aponte o veículo para uma spritesheet em `public/`:
8 colunas (uma por direção) × N linhas (quadros de animação). O comentário no arquivo
documenta a ordem das direções e o ponto de ancoragem.
