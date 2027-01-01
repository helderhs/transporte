import * as THREE from 'three';
import { LiveBatch } from './instances';
import { companyColor } from './livery';
import { ROD_MAT, rodGeometry, vehicleModel, WHEEL_MAT, wheelGeometry } from './vehicles';

/** Daqui em diante as rodas têm menos de 2 px e nem são desenhadas. */
const WHEEL_DIST = 60;

/**
 * Todos os veículos do mapa num punhado de desenhos: um por tipo e material, não importa quantos existam. A cada quadro:
 * `begin`, um `add` por veículo e `end`.
 */
export class FleetRenderer {
  readonly group = new THREE.Group();
  private kinds = new Map<string, LiveBatch>();
  private wheels = {
    rail: new LiveBatch([{ geo: wheelGeometry('rail'), mat: WHEEL_MAT, castShadow: false }]),
    driver: new LiveBatch([{ geo: wheelGeometry('driver'), mat: WHEEL_MAT, castShadow: false }]),
    road: new LiveBatch([{ geo: wheelGeometry('road'), mat: WHEEL_MAT, castShadow: false }]),
  };
  private rods = new LiveBatch([{ geo: rodGeometry(), mat: ROD_MAT, castShadow: false }]);
  private frustum = new THREE.Frustum();
  private sphere = new THREE.Sphere(new THREE.Vector3(), 3);
  private eye = new THREE.Vector3();
  private at = new THREE.Vector3();
  private local = new THREE.Matrix4();

  constructor() {
    this.group.add(this.wheels.rail.group, this.wheels.driver.group, this.wheels.road.group, this.rods.group);
    // a tinta de quem tem dono precisa estar em cena no carregamento, senão compila na primeira compra
    this.batch('bus_co');
  }

  private batch(kind: string) {
    let b = this.kinds.get(kind);
    if (!b) {
      this.kinds.set(kind, (b = new LiveBatch(vehicleModel(kind).parts)));
      this.group.add(b.group);
    }
    return b;
  }

  begin(camera: THREE.PerspectiveCamera) {
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.local.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.eye.copy(camera.position);
  }

  /** Há o que desenhar de um veículo aqui? Com folga: quem está fora da tela ainda pode jogar sombra para dentro. */
  sees(x: number, y: number, z: number) {
    this.sphere.center.set(x, y, z);
    return this.frustum.intersectsSphere(this.sphere);
  }

  /** Um veículo à vista (`sees`). `m` = pose do veículo; `run` = distância já percorrida (gira as rodas); `owner` = companhia que dá a cor (0 = nenhuma). */
  add(kind: string, m: THREE.Matrix4, run: number, owner: number) {
    const model = vehicleModel(kind);
    this.batch(kind).add(m, owner ? companyColor(owner) : undefined);
    if (this.eye.distanceToSquared(this.at.setFromMatrixPosition(m)) > WHEEL_DIST ** 2) return;
    const t = this.local;
    for (const a of model.axles) {
      const road = a.ground < 0.04;
      const ang = -run / a.r;
      const c = Math.cos(ang) * a.r;
      const s = Math.sin(ang) * a.r;
      t.set(c, -s, 0, a.x, s, c, 0, a.ground + a.r, 0, 0, road ? a.half / 0.06 : 1, 0, 0, 0, 0, 1).premultiply(m);
      this.wheels[a.driver ? 'driver' : road ? 'road' : 'rail'].add(t);
    }
    const rod = model.rod;
    if (rod) {
      const ang = -run / rod.r;
      t.makeScale(rod.len, 1, 1).setPosition(rod.x + Math.cos(ang) * rod.crank, rod.y + Math.sin(ang) * rod.crank, 0).premultiply(m);
      this.rods.add(t);
    }
  }

  end() {
    for (const b of this.kinds.values()) b.commit();
    for (const b of Object.values(this.wheels)) b.commit();
    this.rods.commit();
  }

  dispose() {
    for (const b of [...this.kinds.values(), ...Object.values(this.wheels), this.rods]) b.dispose();
    this.group.removeFromParent();
  }
}
