import * as THREE from 'three';
import { EDGE_DX, EDGE_DY } from '@engine/world/types';
import { CONTACT_STRIP, contactStrip, joinStrips } from './contact';
import { companyPaint } from './livery';
import { arc, BRICK, BRICK_DARK, DARK, DECK, DECK_LIP, DECK_SIDE, EDGE, extrude, HOLLOW, PANE_GLASS, pieceKit, PLASTER, ROOF, ROOF_DARK, ROOF_SEAM, solid, STEEL, STONE, WOOD, WOOD_LIGHT, type P3 } from './pieces';
import { WALK_TOP } from './roads';

/**
 * Depósito de trens, garagem, ponto de ônibus e terminal de carga. Medidas a partir do meio do tile, no chão; nos dois primeiros o
 * portão fica em +x, nos outros a rua corre ao longo de x.
 */

const IRON_RED = solid(0xb0402f);
const RUBBER = solid(0x23262b);
const TILE_GREEN = solid(0x4d6a62);
const SLAT = solid(0x9aa4a8);

/** Sombra de contato no chão, em volta de um retângulo (o lado `open` fica sem: é por onde se entra). */
function footStrips(x0: number, x1: number, z: number, y: number, out: number, open?: number) {
  const list = [
    contactStrip([x0, y, z], [x1, y, z], [0, 0, out]),
    contactStrip([x1, y, -z], [x0, y, -z], [0, 0, -out]),
    contactStrip([x0, y, -z], [x0, y, z], [-out, 0, 0]),
  ];
  for (const s of [-1, 1]) if (open !== undefined) list.push(contactStrip([x1, y, s * open], [x1, y, s * z], [out, 0, 0]));
  return list;
}

// ---- depósito de trens: galpão de tijolo com o portão em arco

const SHED = { back: -0.45, front: 0.42, side: 0.36, wall: 0.54, ridge: 0.77 };
/** vão do portão: folga para a chaminé da locomotiva */
const GATE = { half: 0.18, spring: 0.335 };
const gateArch = (r: number, foot = -0.001): [number, number][] => [[r, foot], ...arc(0, GATE.spring, r, r, 0, Math.PI, 12), [-r, foot]];
const pitchAt = (z: number) => SHED.ridge - ((SHED.ridge - SHED.wall) * Math.abs(z)) / SHED.side;

const SHED_FRONT = extrude([[SHED.side, 0], [SHED.side, SHED.wall], [0, SHED.ridge], [-SHED.side, SHED.wall], [-SHED.side, 0]], 0.05, gateArch(GATE.half, 0.0005));
const SHED_BACK = extrude([[SHED.side, 0], [SHED.side, SHED.wall], [0, SHED.ridge], [-SHED.side, SHED.wall], [-SHED.side, 0]], 0.04);
const SHED_ARCH = extrude([...gateArch(GATE.half + 0.034), ...gateArch(GATE.half).reverse()], 0.02);
const SHED_ROOF = extrude(
  [[0.415, pitchAt(0.415)], [0, SHED.ridge], [-0.415, pitchAt(0.415)], [-0.415, pitchAt(0.415) + 0.026], [0, SHED.ridge + 0.034], [0.415, pitchAt(0.415) + 0.026]],
  SHED.front - SHED.back + 0.07,
);
const SHED_SHADE = joinStrips([
  ...footStrips(SHED.back, SHED.front, SHED.side + 0.012, 0.006, 0.115, GATE.half + 0.03),
  ...[-1, 1].map((s) => contactStrip([SHED.back, 0.515, s * (SHED.side + 0.0015)], [SHED.front, 0.515, s * (SHED.side + 0.0015)], [0, -0.13, 0])),
  contactStrip([SHED.back - 0.002, 0.05, -SHED.side], [SHED.back - 0.002, 0.05, SHED.side], [0, 0.09, 0], 0.2),
]);

function trainShed(g: THREE.Group, fine: THREE.Group | undefined, paint: THREE.Material) {
  const { box, beam, shape, small, drum } = pieceKit(g, fine);
  const { back, front, side, wall, ridge } = SHED;
  const long = front - back;
  const mid = (front + back) / 2;
  shape(SHED_FRONT, BRICK, front - 0.025);
  shape(SHED_BACK, BRICK, back + 0.02);
  shape(SHED_ARCH, STONE, front + 0.004);
  // por dentro: escuro, com a boca do galpão ainda à luz
  box(HOLLOW, [0.74, wall + 0.02, side * 2 - 0.05], [back + 0.41, (wall + 0.02) / 2, 0]);
  for (const s of [-1, 1]) {
    box(BRICK, [long - 0.02, wall, 0.03], [mid, wall / 2, s * (side - 0.015)], true);
    box(STONE, [long + 0.012, 0.05, 0.02], [mid, 0.025, s * (side + 0.002)]);
    // pilares e, entre eles, as janelas altas
    for (const x of [back + 0.024, -0.16, 0.13, front - 0.024]) box(BRICK_DARK, [0.05, wall - 0.03, 0.024], [x, (wall - 0.03) / 2, s * (side + 0.004)]);
    for (const x of [-0.293, -0.015, 0.263]) {
      box(STONE, [0.15, 0.27, 0.012], [x, 0.29, s * (side + 0.001)]);
      box(PANE_GLASS, [0.122, 0.236, 0.014], [x, 0.292, s * (side + 0.003)]);
      small(() => {
        box(STEEL, [0.006, 0.236, 0.016], [x, 0.292, s * (side + 0.0035)]);
        for (const y of [0.24, 0.3, 0.36]) box(STEEL, [0.122, 0.006, 0.016], [x, y, s * (side + 0.0035)]);
        box(STONE, [0.166, 0.014, 0.024], [x, 0.158, s * (side + 0.004)]);
      });
    }
    // faixa da companhia embaixo do beiral
    box(paint, [long + 0.012, 0.036, 0.03], [mid, wall - 0.016, s * (side + 0.006)]);
    // folha do portão, aberta para fora
    const hinge = GATE.half + 0.012;
    const leaf = 0.158;
    const swing = 0.16;
    const at = (d: number, out: number): [number, number] => [front + 0.012 + Math.sin(swing) * d + out * Math.cos(swing), s * (hinge + Math.cos(swing) * d - out * Math.sin(swing))];
    const plank = (mat: THREE.Material, d: number, y: number, w: number, h: number, thick: number, out: number, lean = 0) => {
      const [px, pz] = at(d, out);
      box(mat, [thick, h, w], [px, y, pz], thick > 0.01, [lean, s * swing, 0]);
    };
    plank(WOOD, leaf / 2, 0.215, leaf, 0.4, 0.014, 0);
    small(() => {
      for (const y of [0.05, 0.215, 0.38]) plank(WOOD_LIGHT, leaf / 2, y, leaf, 0.018, 0.006, 0.01);
      for (const d of [0.01, leaf - 0.01]) plank(WOOD_LIGHT, d, 0.215, 0.018, 0.33, 0.006, 0.0095);
    });
  }
  // o letreiro da companhia e a janela redonda, em cima do portão
  box(paint, [0.02, 0.042, 0.5], [front + 0.004, 0.565, 0]);
  const ring = (r: number, mat: THREE.Material, out: number) => {
    drum(mat, r, 0.012, [front + out, 0.655, 0], 14, [0, 0, Math.PI / 2]);
    drum(mat, r, 0.012, [back - out, 0.655, 0], 14, [0, 0, Math.PI / 2]);
  };
  ring(0.052, STONE, 0.001);
  ring(0.038, PANE_GLASS, 0.004);
  for (const z of [-0.2, 0.2]) {
    box(STONE, [0.012, 0.27, 0.15], [back - 0.001, 0.29, z]);
    box(PANE_GLASS, [0.014, 0.236, 0.122], [back - 0.003, 0.292, z]);
    small(() => {
      box(STEEL, [0.016, 0.236, 0.006], [back - 0.0035, 0.292, z]);
      for (const y of [0.24, 0.3, 0.36]) box(STEEL, [0.016, 0.006, 0.122], [back - 0.0035, y, z]);
    });
  }

  // telhado de chapa, com o lanternim por onde sai a fumaça e uma claraboia em cada água
  shape(SHED_ROOF, ROOF, mid);
  box(DARK, [long - 0.3, 0.075, 0.1], [mid, ridge + 0.055, 0]);
  box(ROOF_DARK, [long - 0.24, 0.016, 0.17], [mid, ridge + 0.1, 0], true);
  for (const s of [-1, 1]) {
    const lay = (x: number, z0: number, z1: number, w: number, mat: THREE.Material, lift: number, h = 0.012) => beam(mat, [x, pitchAt(z0) + 0.03 + lift, s * z0], [x, pitchAt(z1) + 0.03 + lift, s * z1], w, h);
    lay(mid, 0.13, 0.32, 0.3, STONE, 0.001);
    for (const k of [-1, 0, 1]) lay(mid + k * 0.094, 0.14, 0.31, 0.084, PANE_GLASS, 0.005);
    small(() => {
      for (let k = 0; k <= 9; k++) lay(back - 0.03 + (k / 9) * (long + 0.06), 0.012, 0.412, 0.011, ROOF_SEAM, 0.001, 0.014);
      // venezianas do lanternim
      for (let k = 0; k < 8; k++) box(ROOF_SEAM, [0.008, 0.062, 0.006], [mid - (long - 0.32) / 2 + (k / 7) * (long - 0.32), ridge + 0.055, s * 0.051]);
      // calha e o cano que desce dela
      box(ROOF_DARK, [long + 0.07, 0.016, 0.02], [mid, pitchAt(0.415) + 0.012, s * 0.422]);
      box(ROOF_DARK, [0.014, pitchAt(0.415), 0.014], [back + 0.03, pitchAt(0.415) / 2, s * (side + 0.024)]);
    });
  }
  small(() => {
    shape(SHED_SHADE, CONTACT_STRIP);
    // tambores de óleo e um caixote de ferramentas junto da parede
    for (const [x, z, mat] of [[-0.02, 0.435, IRON_RED], [0.045, 0.43, STEEL], [0.012, -0.435, STEEL]] as const) {
      drum(mat, 0.026, 0.07, [x, 0.035, z]);
      drum(DARK, 0.027, 0.006, [x, 0.048, z]);
    }
    box(WOOD, [0.09, 0.05, 0.055], [-0.31, 0.03, 0.432], true);
    box(WOOD_LIGHT, [0.094, 0.008, 0.059], [-0.31, 0.057, 0.432]);
  });
}

// ---- garagem: oficina dos anos 50, fachada em degraus e telhado de abóbada

const HALL = { back: -0.42, front: 0.2, side: 0.41, wall: 0.31 };
const DOOR = { half: 0.205, high: 0.27 };
const vault = (lift: number, r = 0): [number, number][] => arc(0, HALL.wall + lift, HALL.side + 0.012 + r, 0.13 + r, 0, Math.PI, 14);
const HALL_BODY = extrude([[HALL.side, 0], ...arc(0, HALL.wall, HALL.side, 0.13, 0, Math.PI, 14), [-HALL.side, 0]], 0.03);
const HALL_ROOF = extrude([...vault(0, 0.016), ...vault(0).reverse()], HALL.front - HALL.back + 0.02);
const HALL_RIB = extrude([...vault(0, 0.024), ...vault(0, 0.008).reverse()], 0.014);
const HALL_FACE = extrude(
  [[0.44, 0], [0.44, 0.35], [0.35, 0.35], [0.35, 0.41], [0.25, 0.41], [0.25, 0.475], [-0.25, 0.475], [-0.25, 0.41], [-0.35, 0.41], [-0.35, 0.35], [-0.44, 0.35], [-0.44, 0]],
  0.04,
  [[DOOR.half, 0.0005], [DOOR.half, DOOR.high], [-DOOR.half, DOOR.high], [-DOOR.half, 0.0005]],
);
const HALL_SHADE = joinStrips([
  ...footStrips(HALL.back, HALL.front, HALL.side + 0.002, 0.006, 0.085, DOOR.half + 0.03),
  ...[-1, 1].map((s) => contactStrip([HALL.back, HALL.wall, s * (HALL.side + 0.0015)], [HALL.front, HALL.wall, s * (HALL.side + 0.0015)], [0, -0.09, 0])),
]);

function motorGarage(g: THREE.Group, fine: THREE.Group | undefined, paint: THREE.Material) {
  const { box, shape, small, drum } = pieceKit(g, fine);
  const { back, front, side, wall } = HALL;
  const long = front - back;
  const mid = (front + back) / 2;
  shape(HALL_FACE, PLASTER, front);
  shape(HALL_BODY, PLASTER, back + 0.015);
  box(HOLLOW, [0.52, wall + 0.05, side * 2 - 0.05], [back + 0.28, (wall + 0.05) / 2, 0]);
  for (const s of [-1, 1]) {
    box(PLASTER, [long - 0.02, wall, 0.03], [mid, wall / 2, s * (side - 0.015)], true);
    box(TILE_GREEN, [long + 0.01, 0.07, 0.012], [mid, 0.035, s * (side + 0.001)]);
    for (const x of [mid - 0.16, mid + 0.14]) {
      box(STONE, [0.2, 0.13, 0.012], [x, 0.2, s * (side + 0.001)]);
      box(PANE_GLASS, [0.18, 0.108, 0.014], [x, 0.2, s * (side + 0.003)]);
      small(() => {
        for (const k of [-1, 0, 1]) box(STEEL, [0.005, 0.108, 0.016], [x + k * 0.045, 0.2, s * (side + 0.0035)]);
        box(STEEL, [0.18, 0.005, 0.016], [x, 0.215, s * (side + 0.0035)]);
      });
    }
    // na frente: rodapé de azulejo e a janelinha do escritório
    box(TILE_GREEN, [0.044, 0.07, 0.22], [front + 0.001, 0.035, s * 0.332]);
    box(STONE, [0.05, 0.125, 0.115], [front, 0.19, s * 0.33]);
    box(PANE_GLASS, [0.054, 0.102, 0.092], [front, 0.19, s * 0.33]);
    small(() => box(STEEL, [0.056, 0.102, 0.005], [front, 0.19, s * 0.33]));
    // capa da platibanda, um degrau de cada vez
    box(STONE, [0.056, 0.014, 0.096], [front, 0.357, s * 0.397]);
    box(STONE, [0.056, 0.014, 0.106], [front, 0.417, s * 0.302]);
  }
  box(STONE, [0.056, 0.014, 0.512], [front, 0.482, 0]);
  // as cores da companhia: a faixa e a placa em cima do portão
  box(paint, [0.047, 0.026, 0.882], [front, 0.318, 0]);
  box(paint, [0.052, 0.07, 0.34], [front, 0.412, 0]);
  small(() => {
    for (const y of [0.4, 0.424]) box(WOOD_LIGHT, [0.054, 0.01, y < 0.41 ? 0.2 : 0.26], [front, y, 0]);
    box(PANE_GLASS, [0.016, 0.24, 0.006], [front + 0.024, 0.13, DOOR.half + 0.012]);
  });
  // porta de enrolar, quase toda recolhida
  box(SLAT, [0.02, 0.062, DOOR.half * 2], [front - 0.004, DOOR.high - 0.031, 0]);
  small(() => {
    for (const k of [0, 1, 2]) box(ROOF_DARK, [0.023, 0.004, DOOR.half * 2], [front - 0.004, DOOR.high - 0.016 - k * 0.018, 0]);
    box(EDGE, [0.024, 0.008, DOOR.half * 2], [front - 0.004, DOOR.high - 0.062, 0]);
  });

  shape(HALL_ROOF, ROOF, mid);
  small(() => {
    for (let k = 0; k < 6; k++) shape(HALL_RIB, ROOF_SEAM, back + 0.03 + (k / 5) * (long - 0.1));
    drum(ROOF_DARK, 0.03, 0.07, [mid - 0.1, wall + 0.165, 0.06], 8);
    drum(ROOF_SEAM, 0.042, 0.014, [mid - 0.1, wall + 0.203, 0.06], 8);
    shape(HALL_SHADE, CONTACT_STRIP);
    // bomba de combustível com o globo, e a pilha de pneus
    box(STONE, [0.12, 0.024, 0.075], [0.355, 0.02, 0.37]);
    box(paint, [0.045, 0.115, 0.04], [0.355, 0.088, 0.37], true);
    box(WOOD_LIGHT, [0.047, 0.03, 0.03], [0.355, 0.115, 0.37]);
    drum(STEEL, 0.01, 0.024, [0.355, 0.156, 0.37], 6);
    shape(new THREE.IcosahedronGeometry(0.021, 1), STONE, 0.355, 0.182, 0.37);
    for (const [x, z, n] of [[0.29, -0.365, 3], [0.36, -0.385, 2]] as const) for (let k = 0; k < n; k++) drum(RUBBER, 0.034, 0.02, [x + (k % 2) * 0.004, 0.018 + k * 0.021, z], 10);
  });
}

/** Depósito ferroviário (`rail`) ou garagem (`road`), com as faixas na cor da companhia dona. `fine` recebe as miudezas, que só se desenham de perto. */
export function buildDepot3D(parent: THREE.Group, x: number, y: number, dir: number, baseY: number, kind: 'rail' | 'road', owner: number, fine?: THREE.Group, lamps?: THREE.Matrix4[]) {
  const g = new THREE.Group();
  const small = fine && new THREE.Group();
  (kind === 'rail' ? trainShed : motorGarage)(g, small, companyPaint(owner));
  // só depois de pronto vai para o lugar: `beam` mede tudo a partir da origem
  for (const o of small ? [g, small] : [g]) {
    o.position.set(x + 0.5, baseY, y + 0.5);
    o.rotation.y = Math.atan2(-EDGE_DY[dir], EDGE_DX[dir]);
  }
  parent.add(g);
  if (small) fine!.add(small);
  // uma luz de cada lado do portão
  g.updateMatrix();
  const spots: P3[] = kind === 'rail' ? [[0.475, 0.47, -0.275], [0.475, 0.47, 0.275]] : [[0.245, 0.3, -0.262], [0.245, 0.3, 0.262]];
  for (const at of spots) lamps?.push(new THREE.Matrix4().makeScale(0.42, 0.42, 0.42).setPosition(new THREE.Vector3(...at).applyMatrix4(g.matrix)));
}

// ---- beira da rua

/** Abrigo de ônibus de um lado da rua (`s` = −1 ou 1). */
function busShelter(k: ReturnType<typeof pieceKit>, s: number, paint: THREE.Material) {
  const { box, small, drum } = k;
  const top = 0.292;
  box(paint, [0.48, 0.02, 0.19], [0, top + 0.012, s * 0.345], true, [s * 0.07, 0, 0]);
  box(ROOF_DARK, [0.46, 0.012, 0.17], [0, top - 0.002, s * 0.345], false, [s * 0.07, 0, 0]);
  for (const x of [-0.2, 0.2]) box(STEEL, [0.016, top, 0.016], [x, top / 2, s * 0.415], true);
  // fundo: vidro em cima, ripas embaixo
  box(PANE_GLASS, [0.384, 0.1, 0.006], [0, 0.215, s * 0.417]);
  box(WOOD, [0.384, 0.05, 0.008], [0, 0.13, s * 0.417]);
  small(() => {
    for (const x of [-0.067, 0.067]) box(STEEL, [0.006, 0.1, 0.009], [x, 0.215, s * 0.417]);
    for (const x of [-0.2, 0.2]) box(STEEL, [0.012, 0.012, 0.15], [x, top - 0.014, s * 0.35]);
    // banco
    box(WOOD, [0.25, 0.01, 0.04], [-0.03, 0.108, s * 0.385]);
    for (const x of [-0.13, 0.07]) box(STEEL, [0.01, 0.045, 0.03], [x, 0.084, s * 0.385]);
  });
  // placa do ponto, virada para quem vem
  const px = s * 0.31;
  drum(STEEL, 0.008, 0.36, [px, 0.18, s * 0.29], 6);
  drum(paint, 0.044, 0.012, [px, 0.35, s * 0.29], 14, [0, 0, Math.PI / 2]);
  small(() => {
    drum(WOOD_LIGHT, 0.03, 0.016, [px, 0.35, s * 0.29], 14, [0, 0, Math.PI / 2]);
    box(STEEL, [0.018, 0.014, 0.034], [px, 0.352, s * 0.29]);
    box(WOOD_LIGHT, [0.01, 0.06, 0.044], [px, 0.26, s * 0.29]);
  });
}

/** Doca de carga de um lado da rua: plataforma, portas de enrolar e a marquise. */
function truckDock(k: ReturnType<typeof pieceKit>, s: number, paint: THREE.Material) {
  const { box, beam, small } = k;
  box(DECK_SIDE, [0.74, 0.075, 0.19], [0, 0.0375, s * 0.385], true);
  box(DECK, [0.74, 0.012, 0.175], [0, 0.08, s * 0.392]);
  box(DECK_LIP, [0.748, 0.02, 0.02], [0, 0.077, s * 0.3]);
  box(PLASTER, [0.74, 0.27, 0.05], [0, 0.215, s * 0.455], true);
  for (const x of [-0.19, 0.19]) {
    box(STONE, [0.25, 0.2, 0.01], [x, 0.183, s * 0.4295]);
    box(SLAT, [0.22, 0.185, 0.012], [x, 0.178, s * 0.428]);
    small(() => {
      for (let q = 0; q < 6; q++) box(ROOF_DARK, [0.22, 0.003, 0.014], [x, 0.105 + q * 0.029, s * 0.4275]);
      // batentes de borracha na beirada
      for (const d of [-0.08, 0.08]) box(RUBBER, [0.03, 0.045, 0.012], [x + d, 0.05, s * 0.287]);
    });
  }
  // atrás: rodapé, janelas altas e a faixa da companhia
  box(TILE_GREEN, [0.744, 0.055, 0.052], [0, 0.103, s * 0.457]);
  box(paint, [0.742, 0.022, 0.052], [0, 0.322, s * 0.457]);
  for (const x of [-0.2, 0.2]) {
    box(STONE, [0.2, 0.085, 0.01], [x, 0.24, s * 0.4795]);
    box(PANE_GLASS, [0.18, 0.066, 0.012], [x, 0.24, s * 0.4805]);
    small(() => {
      for (const d of [-0.045, 0, 0.045]) box(STEEL, [0.005, 0.066, 0.014], [x + d, 0.24, s * 0.4807]);
    });
  }
  // marquise com a testeira na cor da companhia
  box(ROOF, [0.8, 0.018, 0.235], [0, 0.356, s * 0.37], true, [s * 0.05, 0, 0]);
  box(paint, [0.804, 0.036, 0.014], [0, 0.353, s * 0.254]);
  small(() => {
    for (let q = 0; q < 7; q++) box(ROOF_SEAM, [0.01, 0.024, 0.232], [-0.36 + q * 0.12, 0.358, s * 0.37], false, [s * 0.05, 0, 0]);
    for (const x of [-0.36, 0, 0.36]) beam(STEEL, [x, 0.27, s * 0.43], [x, 0.345, s * 0.275], 0.012);
    for (const at of [[0, -0.37], [0, 0.37]]) box(EDGE, [0.012, 0.055, 0.012], [at[1], 0.112, s * 0.302]);
  });
}

const STOP_SHADES = [
  joinStrips([-1, 1].map((s) => contactStrip([-0.2, WALK_TOP + 0.003, s * 0.418], [0.2, WALK_TOP + 0.003, s * 0.418], [0, 0, -s * 0.09]))),
  joinStrips(
    [-1, 1].flatMap((s) => [
      // no pé da plataforma, no fundo dela e embaixo da marquise
      contactStrip([-0.37, 0.004, s * 0.2895], [0.37, 0.004, s * 0.2895], [0, 0, -s * 0.05]),
      contactStrip([-0.37, 0.0868, s * 0.4295], [0.37, 0.0868, s * 0.4295], [0, 0, -s * 0.1]),
      contactStrip([-0.37, 0.348, s * 0.4205], [0.37, 0.348, s * 0.4205], [0, -0.12, 0]),
      ...[-1, 1].map((e) => contactStrip([e * 0.3705, 0.004, s * 0.29], [e * 0.3705, 0.004, s * 0.48], [e * 0.07, 0, 0])),
    ]),
  ),
];

/** Ponto de ônibus ou terminal de carga, com a cobertura e a placa na cor da companhia dona. */
export function buildRoadStop3D(parent: THREE.Group, data: number, x: number, y: number, baseY: number, lampMats: THREE.Matrix4[], owner: number, fine?: THREE.Group) {
  const isTruck = (data & 1) === 1;
  const axis = (data >> 1) & 1;
  const g = new THREE.Group();
  const small = fine && new THREE.Group();
  const paint = companyPaint(owner);
  const k = pieceKit(g, small);
  for (const s of [-1, 1]) (isTruck ? truckDock : busShelter)(k, s, paint);
  k.small(() => k.shape(STOP_SHADES[isTruck ? 1 : 0], CONTACT_STRIP));
  if (isTruck) {
    // ponte rolante que atravessa a rua, de uma marquise à outra
    k.box(paint, [0.05, 0.05, 0.86], [0, 0.545, 0], true);
    for (const s of [-1, 1]) k.box(STEEL, [0.045, 0.2, 0.03], [0, 0.45, s * 0.41], true);
    k.box(STEEL, [0.075, 0.034, 0.075], [0, 0.505, 0.07]);
    k.small(() => {
      k.box(STEEL, [0.005, 0.07, 0.005], [0, 0.455, 0.07]);
      k.box(EDGE, [0.022, 0.026, 0.022], [0, 0.415, 0.07]);
    });
  }
  for (const o of small ? [g, small] : [g]) {
    o.position.set(x + 0.5, baseY, y + 0.5);
    if (axis === 1) o.rotation.y = -Math.PI / 2;
  }
  // uma lâmpada embaixo de cada cobertura
  g.updateMatrix();
  for (const s of [-1, 1]) {
    const at = isTruck ? new THREE.Vector3(0, 0.33, s * 0.36) : new THREE.Vector3(0, 0.262, s * 0.34);
    lampMats.push(new THREE.Matrix4().makeScale(isTruck ? 0.5 : 0.7, 0.5, isTruck ? 0.5 : 0.7).setPosition(at.applyMatrix4(g.matrix)));
  }
  parent.add(g);
  if (small) fine!.add(small);
}
