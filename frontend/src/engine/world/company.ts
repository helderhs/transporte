/**
 * Companhias: cada jogador tem a sua, com nome e cor. A ferrovia é de quem construiu (`world.railOwner`); as ruas são de todos.
 * Por enquanto o dono só muda a aparência: quem vai impedir de mexer na ferrovia dos outros é o servidor.
 */
export interface Company {
  /** 1 em diante; 0 = sem dono */
  id: number;
  name: string;
  color: number;
}

export const COMPANY_COLORS: readonly { name: string; hex: number }[] = [
  { name: 'Azul', hex: 0x2468e8 },
  { name: 'Celeste', hex: 0x3fb8f2 },
  { name: 'Turquesa', hex: 0x12a594 },
  { name: 'Verde-limão', hex: 0xa4d422 },
  { name: 'Amarelo', hex: 0xf7c61b },
  { name: 'Laranja', hex: 0xf5791d },
  { name: 'Vermelho', hex: 0xd92d2a },
  { name: 'Rosa', hex: 0xee4f9b },
  { name: 'Roxo', hex: 0x7a3fd6 },
  { name: 'Branco', hex: 0xf4f3ee },
];
