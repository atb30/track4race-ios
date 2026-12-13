import test from 'node:test';
import assert from 'node:assert/strict';
import { handleTeamRunnersFunction, teamsForUser, userCanManageDevice } from './teamRunners.mjs';

const L4R = 'L4R-0123456789ABCDEF0123456789ABCDEF';

function setup() {
  let db = {
    Team: [
      { id: 't1', name: 'Rojo', color: '#ff0000', allowed_user_emails: ['ana@x.es'] },
      { id: 't2', name: 'Azul', color: '#0000ff', allowed_user_emails: ['otro@x.es'] },
    ],
    Runner: [{ id: 'r2', name: 'Bea', team_id: 't2', device_id: '222' }],
    GpsDevice: [{ id: 'g2', device_imei: '222', runner_id: 'r2', team_id: 't2' }],
    User: [{ id: 'u1', email: 'ana@x.es', role: 'user', can_manage_runners: true }, { id: 'u4', email: 'ana@x.es', role: 'user' }],
  };
  const registered = [];
  const call = (user, input, registerDevice = async (d) => { registered.push(d.uniqueId); return { status: 200, body: { created: true } }; }) =>
    handleTeamRunnersFunction({ name: 'teamRunners', input, user, readDb: () => db, writeDb: (next) => { db = next; }, registerDevice, now: () => '2026-12-07T00:00:00.000Z' });
  return { call, registered, get db() { return db; } };
}

const ana = { id: 'u1', email: 'ana@x.es', role: 'user' };
const nobody = { id: 'u3', email: 'sin@x.es', role: 'user' };

test('cada usuario ve solo los equipos y corredores de los suyos', async () => {
  const t = setup();
  assert.deepEqual(teamsForUser(t.db, ana).map((x) => x.id), ['t1']);
  assert.equal(teamsForUser(t.db, { role: 'admin' }).length, 2);
  const list = await t.call(ana, { action: 'list' });
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.teams.map((x) => x.id), ['t1']);
  assert.equal(list.body.runners.length, 0);
  assert.equal((await t.call(nobody, { action: 'list' })).body.teams.length, 0);
  assert.equal((await t.call(nobody, { action: 'saveRunner', runner: { name: 'X', team_id: 't1', device_id: '9' } })).status, 403);
});

test('añadir corredor: alta en Traccar y en Track4Race con su equipo', async () => {
  const t = setup();
  const res = await t.call(ana, { action: 'saveRunner', runner: { name: 'Carla', team_id: 't1', device_id: ` ${L4R} `, is_active: true } });
  assert.equal(res.status, 200);
  assert.deepEqual(t.registered, [L4R]);
  const runner = t.db.Runner.find((r) => r.name === 'Carla');
  assert.equal(runner.team_id, 't1');
  assert.equal(runner.created_by, 'ana@x.es');
  const device = t.db.GpsDevice.find((d) => d.device_imei === L4R);
  assert.equal(device.runner_id, runner.id);
  assert.equal(device.team_id, 't1');
  assert.equal(device.color, '#ff0000');
  assert.ok(userCanManageDevice(t.db, ana, L4R.toLowerCase()));
  assert.ok(!userCanManageDevice(t.db, ana, '222'));
});

test('no puede usar equipos ni corredores ajenos ni dispositivos ya asignados', async () => {
  const t = setup();
  assert.equal((await t.call(ana, { action: 'saveRunner', runner: { name: 'X', team_id: 't2', device_id: '9' } })).status, 403);
  assert.equal((await t.call(ana, { action: 'saveRunner', runner: { id: 'r2', name: 'Bea', team_id: 't1', device_id: '222' } })).status, 404);
  assert.equal((await t.call(ana, { action: 'saveRunner', runner: { name: 'X', team_id: 't1', device_id: '222' } })).status, 409);
  assert.equal((await t.call(ana, { action: 'deleteRunner', id: 'r2' })).status, 404);
  assert.equal(t.db.Runner.length, 1);
});

test('cambiar de dispositivo y borrar corredor quitan la autorización anterior', async () => {
  const t = setup();
  await t.call(ana, { action: 'saveRunner', runner: { name: 'Carla', team_id: 't1', device_id: '111' } });
  const runner = t.db.Runner.find((r) => r.name === 'Carla');
  const res = await t.call(ana, { action: 'saveRunner', runner: { id: runner.id, name: 'Carla R.', team_id: 't1', device_id: '333' } });
  assert.equal(res.status, 200);
  assert.ok(!t.db.GpsDevice.some((d) => d.device_imei === '111'));
  assert.ok(t.db.GpsDevice.some((d) => d.device_imei === '333' && d.runner_id === runner.id));
  assert.equal((await t.call(ana, { action: 'deleteRunner', id: runner.id })).status, 200);
  assert.ok(!t.db.Runner.some((r) => r.id === runner.id));
  assert.ok(!t.db.GpsDevice.some((d) => d.runner_id === runner.id));
});

test('si Traccar falla, el corredor se guarda y se avisa', async () => {
  const t = setup();
  const res = await t.call(ana, { action: 'saveRunner', runner: { name: 'Dani', team_id: 't1', device_id: '444' } }, async () => { throw new Error('Traccar caído'); });
  assert.equal(res.status, 200);
  assert.equal(res.body.traccarWarning, 'Traccar caído');
  assert.ok(t.db.Runner.some((r) => r.name === 'Dani'));
});

test('sin permiso del admin solo puede ver, no añadir ni borrar', async () => {
  const t = setup();
  const viewer = { id: 'u4', email: 'ana@x.es', role: 'user' };
  const list = await t.call(viewer, { action: 'list' });
  assert.equal(list.status, 200);
  assert.equal(list.body.canManage, false);
  assert.equal((await t.call(ana, { action: 'list' })).body.canManage, true);
  const res = await t.call(viewer, { action: 'saveRunner', runner: { name: 'X', team_id: 't1', device_id: '9' } });
  assert.equal(res.status, 403);
  assert.equal(t.registered.length, 0);
  assert.equal((await t.call(viewer, { action: 'deleteRunner', id: 'r2' })).status, 403);
});

test('el equipo guarda FTP y peso de su corredora (número o vacío)', async () => {
  const t = setup();
  await t.call(ana, { action: 'saveRunner', runner: { name: 'Dana', team_id: 't1', device_id: '333', ftp_watts: '245', weight_kg: 58.5 } });
  let runner = t.db.Runner.find((r) => r.name === 'Dana');
  assert.equal(runner.ftp_watts, 245);
  assert.equal(runner.weight_kg, 58.5);
  await t.call(ana, { action: 'saveRunner', runner: { id: runner.id, name: 'Dana', team_id: 't1', device_id: '333', ftp_watts: '', weight_kg: -3 } });
  runner = t.db.Runner.find((r) => r.name === 'Dana');
  assert.equal(runner.ftp_watts, null);
  assert.equal(runner.weight_kg, null);
});
