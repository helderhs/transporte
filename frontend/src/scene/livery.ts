import * as THREE from 'three';
import type { Company } from '@engine/world/company';
import { markShared } from './dispose';
import { patchShader } from './wind';

/**
 * A cor de cada companhia. Um material por companhia, no mapa inteiro: trocar a cor é mudar um valor, sem refazer nada.
 * Quem usa o material pinta cada vértice com a cor da peça (concreto, aço) ou com `OWN`, que vira a cor da companhia.
 */
export const OWN = new THREE.Color(-1, -1, -1);

/** Refletivo: à noite a cor brilha um pouco, para a divisa continuar legível. */
const NIGHT_GLOW = { value: 0 };

const colors = new Map<number, THREE.Color>();
const materials = new Map<number, THREE.MeshStandardMaterial>();
const paints = new Map<number, THREE.MeshStandardMaterial>();

/** A cor de uma companhia. É sempre o mesmo objeto: quem o guarda acompanha a troca de cor. */
export function companyColor(company: number) {
  let c = colors.get(company);
  if (!c) colors.set(company, (c = new THREE.Color(0x9aa0a6)));
  return c;
}

/** Material de vértice colorido em que `OWN` é a cor da companhia. */
export function companyMaterial(company: number) {
  let m = materials.get(company);
  if (!m) {
    m = markShared(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }));
    const uCompany = { value: companyColor(company) };
    patchShader(m, 'company', (shader) => {
      Object.assign(shader.uniforms, { uCompany, uNightGlow: NIGHT_GLOW });
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uCompany;\nuniform float uNightGlow;')
        .replace('#include <color_fragment>', 'bool own = vColor.r < 0.0;\ndiffuseColor.rgb = own ? uCompany : vColor;')
        .replace('#include <emissivemap_fragment>', 'if (own) totalEmissiveRadiance += uCompany * uNightGlow;');
    });
    materials.set(company, m);
  }
  return m;
}

/** Tinta da companhia para uma peça solta (`Mesh`): o `bakeMeshes` junta todas no material dela. */
export function companyPaint(company: number) {
  let m = paints.get(company);
  if (!m) {
    m = markShared(new THREE.MeshStandardMaterial({ color: OWN }));
    m.userData.bakeInto = companyMaterial(company);
    paints.set(company, m);
  }
  return m;
}

export function setLiveries(companies: readonly Company[]) {
  for (const c of companies) companyColor(c.id).setHex(c.color);
}

export function setLiveryNight(night: number) {
  NIGHT_GLOW.value = night * 0.16;
}
