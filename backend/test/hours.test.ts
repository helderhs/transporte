import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hoursText, isOpen, minuteOfDay } from '../src/modules/worlds/hours';

test('horário do mundo', () => {
  const day = { open: 8 * 60, close: 22 * 60 };
  assert.equal(isOpen(day, 8 * 60), true);
  assert.equal(isOpen(day, 22 * 60), false);
  assert.equal(isOpen(day, 3 * 60), false);
  const night = { open: 19 * 60, close: 2 * 60 };
  assert.equal(isOpen(night, 23 * 60), true);
  assert.equal(isOpen(night, 60), true);
  assert.equal(isOpen(night, 12 * 60), false);
  assert.equal(isOpen({ open: 300, close: 300 }, 0), true, 'iguais = o dia inteiro');
  assert.equal(hoursText(day), 'das 08:00 às 22:00');
  assert.equal(hoursText({ open: 0, close: 0 }), null);
});

test('o fuso é o do servidor de jogo, não o da máquina', () => {
  const at = new Date('2026-01-10T03:30:00Z');
  assert.equal(minuteOfDay('America/Sao_Paulo', at), 30);
  assert.equal(minuteOfDay('UTC', at), 210);
});
