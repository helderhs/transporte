export function rgb(c: number): [number, number, number] {
  return [(c >> 16) & 255, (c >> 8) & 255, c & 255];
}

export function fromRgb(r: number, g: number, b: number): number {
  const cl = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  return (cl(r) << 16) | (cl(g) << 8) | cl(b);
}

export function css(c: number, a = 1): string {
  const [r, g, b] = rgb(c);
  return a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
}

/** Multiplica o brilho (f < 1 escurece, f > 1 clareia). */
export function shade(c: number, f: number): number {
  const [r, g, b] = rgb(c);
  return fromRgb(r * f, g * f, b * f);
}

export function mix(a: number, b: number, t: number): number {
  const A = rgb(a);
  const B = rgb(b);
  return fromRgb(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
}

export function lighten(c: number, t: number): number {
  return mix(c, 0xffffff, t);
}

/** Aquece a cor com luz solar suave (golden hour). */
export function warm(c: number, t: number): number {
  return mix(c, 0xfff0cc, t);
}

/** Esfria a cor para sombras naturais (azul-petróleo em vez de preto). */
export function cool(c: number, t: number): number {
  return mix(c, 0x1b3048, t);
}
