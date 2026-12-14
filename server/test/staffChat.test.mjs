import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StaffChatStore, publicMessage } from '../staffChat.mjs';

const DEVICE = 'L4R-AAAAAAAA0000400080000000000000AB';

test('conversación en los dos sentidos, guardada por carrera', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'staff-'));
  let now = Date.parse('2026-12-14T10:00:00Z');
  const store = new StaffChatStore({ file: path.join(dir, 'chat.json'), audioDir: path.join(dir, 'audio'), now: () => now });
  const a = store.send(DEVICE, { from: 'director', author: 'Directora', text: 'Ven al coche', kind: 'quick', raceKey: 'race:1' });
  now += 60000;
  const b = store.send(DEVICE, { from: 'staff', author: 'Pedro', text: 'Voy' });
  assert.equal(a.kind, 'quick');
  assert.equal(b.race_key, 'race:1', 'la respuesta del staff queda en la carrera de la conversación');
  assert.equal(store.summary([DEVICE])[DEVICE].unread, 1);
  store.mark(DEVICE, [b.id], 'read_at', 'director');
  assert.equal(store.summary([DEVICE])[DEVICE].unread, 0);
  // Otra carrera al día siguiente: el histórico de cada una va aparte.
  now += 24 * 3600 * 1000;
  store.send(DEVICE, { from: 'staff', text: 'Buenos días' });
  store.send(DEVICE, { from: 'director', text: 'Etapa 2', raceKey: 'race:2' });
  assert.deepEqual(store.list(DEVICE, { raceKey: 'race:1' }).map((m) => m.text), ['Ven al coche', 'Voy']);
  assert.deepEqual(store.list(DEVICE, { raceKey: 'race:2' }).map((m) => m.text), ['Etapa 2']);
  // Se guarda en disco.
  store.flush();
  const again = new StaffChatStore({ file: path.join(dir, 'chat.json'), now: () => now });
  assert.equal(again.list(DEVICE).length, 4);
});

test('mensaje de voz: se guarda el audio y no se expone su archivo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'staff-'));
  const store = new StaffChatStore({ audioDir: path.join(dir, 'audio') });
  const m = store.send(DEVICE, { from: 'director', audioBase64: Buffer.from('fake-audio').toString('base64'), audioMime: 'audio/mp4', audioDuration: 3.4 });
  assert.equal(m.kind, 'voice');
  assert.ok(fs.existsSync(store.audioPath(m)));
  assert.deepEqual(publicMessage(m).audio, { mime: 'audio/mp4', duration: 3.4 });
  assert.throws(() => store.send(DEVICE, { from: 'director', text: '   ' }), /Escribe o graba/);
});

test('el staff también manda mensajes de voz a la dirección', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'staff-'));
  const store = new StaffChatStore({ audioDir: path.join(dir, 'audio') });
  const m = store.send(DEVICE, { from: 'staff', author: 'Juan', kind: 'text', audioBase64: Buffer.from('aac').toString('base64'), audioMime: 'audio/mp4', audioDuration: 2 });
  assert.equal(m.kind, 'voice');
  assert.equal(m.from, 'staff');
  assert.equal(store.summary([DEVICE])[DEVICE].unread, 1);
});
