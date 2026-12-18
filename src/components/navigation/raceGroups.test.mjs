import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateGroups } from './raceGroups.mjs';

const rider = (id, age = 2) => ({ id, position_age_seconds: age });
const gapsOf = (list) => new Map(list.map(([id, toPrev, toHead]) => [id, {
  toPrev: toPrev == null ? undefined : { ms: toPrev * 1000, estimated: false },
  toHead: toHead == null ? undefined : { ms: toHead * 1000, estimated: false },
}]));

test('forma grupos por la diferencia con la de delante', () => {
  const riders = ['a', 'b', 'c', 'd', 'e'].map((id) => rider(id));
  // b va con la cabeza (a); c a 2 s de b; d a 40 s; e a 3 s de d.
  const gaps = gapsOf([['b', null, 1], ['c', 2, 3], ['d', 40, 43], ['e', 3, 46]]);
  const { groups } = updateGroups(riders, gaps, {}, 0);
  assert.deepEqual(groups.map((g) => g.ids), [['a', 'b', 'c'], ['d', 'e']]);
  assert.equal(groups[1].toPrevMs, 40000);
  assert.equal(groups[1].toHeadMs, 43000);
});

test('no se separa por un hueco puntual; sí si dura 20 s', () => {
  const riders = [rider('a'), rider('b')];
  let { state } = updateGroups(riders, gapsOf([['b', null, 2]]), {}, 0);
  let r = updateGroups(riders, gapsOf([['b', null, 15]]), state, 1000);
  assert.equal(r.groups.length, 1);
  r = updateGroups(riders, gapsOf([['b', null, 15]]), r.state, 15000);
  assert.equal(r.groups.length, 1);
  r = updateGroups(riders, gapsOf([['b', null, 15]]), r.state, 22000);
  assert.equal(r.groups.length, 2);
});

test('entre 5 y 10 s se queda como estaba y se une tras 10 s por debajo de 5', () => {
  const riders = [rider('a'), rider('b')];
  let r = updateGroups(riders, gapsOf([['b', null, 30]]), {}, 0);
  assert.equal(r.groups.length, 2);
  r = updateGroups(riders, gapsOf([['b', null, 7]]), r.state, 1000);
  assert.equal(r.groups.length, 2);
  r = updateGroups(riders, gapsOf([['b', null, 3]]), r.state, 2000);
  assert.equal(r.groups.length, 2);
  r = updateGroups(riders, gapsOf([['b', null, 3]]), r.state, 12500);
  assert.equal(r.groups.length, 1);
});

test('las que no tienen señal no cuentan', () => {
  const riders = [rider('a'), rider('x', 120), rider('b')];
  const gaps = gapsOf([['b', null, 2]]);
  const { groups, byId } = updateGroups(riders, gaps, {}, 0);
  assert.deepEqual(groups.map((g) => g.ids), [['a', 'b']]);
  assert.equal(byId.get('x').stale, true);
});
