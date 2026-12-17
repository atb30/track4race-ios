import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RaceChatStore } from '../raceChat.mjs';

const A = 'L4R-AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA';
const B = 'L4R-BBBBBBBB-BBBB-BBBB-BBBB-BBBBBBBBBBBB';

test('chat de carrera: una sala por equipo y track con la dirección y todo el staff', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'race-chat-'));
  let now = Date.parse('2026-12-17T10:00:00Z');
  const store = new RaceChatStore({ file: path.join(dir, 'chat.json'), audioDir: path.join(dir, 'audio'), now: () => now });
  const room = store.touch('team1', 'race:etapa1');
  assert.equal(store.currentRoom('team1', { recentOnly: true }), room);

  store.send(room, { sender: 'director', author: 'Agustín', text: 'Todos a meta' });
  now += 1000;
  const fromA = store.send(room, { sender: 'staff', deviceId: A, author: 'Juan', role: 'Mecánico', text: 'Voy' });
  now += 1000;
  store.send(room, { sender: 'staff', deviceId: B, author: 'Ana', text: 'Recibido' });

  // A ve su mensaje como suyo y los demás (dirección y Ana) como recibidos.
  const viewA = store.list(room).map((m) => store.forDevice(m, A, room));
  assert.deepEqual(viewA.map((m) => m.from), ['director', 'staff', 'director']);
  assert.equal(viewA[2].author, 'Ana');
  // B ve a Juan con su función.
  const viewB = store.list(room).map((m) => store.forDevice(m, B, room));
  assert.equal(viewB[1].author, 'Juan · Mecánico');

  // Sin leer para la dirección: los dos del staff; al leerlos, cero.
  assert.equal(store.summary([room]).unread, 2);
  store.markDirector([room], store.list(room).map((m) => m.id));
  assert.equal(store.summary([room]).unread, 0);
  assert.ok(store.forDevice(fromA, A, room).read_at);

  // B lee el mensaje de la dirección: le consta a la dirección.
  const directorMsg = store.list(room)[0];
  store.markDevice(room, B, [directorMsg.id], 'read');
  assert.equal(store.forDirector(directorMsg, room).read_count, 1);

  // Otra carrera del mismo equipo es otra sala; se guarda y se recupera.
  now += 13 * 60 * 60 * 1000;
  assert.equal(store.currentRoom('team1', { recentOnly: true }), null);
  const next = store.touch('team1', 'race:etapa2');
  assert.equal(store.list(next).length, 0);
  store.flush();
  const again = new RaceChatStore({ file: path.join(dir, 'chat.json'), now: () => now });
  assert.equal(again.list(again.room('team1', 'race:etapa1')).length, 3);
  assert.equal(again.find(fromA.id).message.author, 'Juan');
});

test('chat de carrera: mensajes de voz del staff', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'race-chat-'));
  const store = new RaceChatStore({ audioDir: path.join(dir, 'audio') });
  const room = store.room('team1', 'general', true);
  const m = store.send(room, { sender: 'staff', deviceId: A, author: 'Juan', audioBase64: Buffer.from('aac').toString('base64'), audioMime: 'audio/mp4', audioDuration: 2 });
  assert.equal(m.kind, 'voice');
  assert.ok(fs.existsSync(store.audioPath(m)));
});
