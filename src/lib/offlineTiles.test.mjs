import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLocalStyle, latToTileY, lngToTileX, tilesForRoute } from './offlineTiles.mjs';

test('conversión a teselas', () => {
  assert.equal(lngToTileX(-180, 1), 0);
  assert.equal(lngToTileX(179.9, 1), 1);
  assert.equal(latToTileY(0.1, 1), 0);
  assert.equal(latToTileY(-0.1, 1), 1);
});

test('el paquete de un track cubre el recorrido con margen y tiene un tamaño razonable', () => {
  // ~150 km en diagonal por Castilla y León.
  const route = Array.from({ length: 1500 }, (_, i) => ({ lat: 40.9 + i * 0.0006, lng: -5.7 + i * 0.0008 }));
  const tiles = tilesForRoute(route, { maxZoom: 14 });
  const z14 = tiles.filter((t) => t.startsWith('14/'));
  assert.ok(z14.length > 150 && z14.length < 900, `z14: ${z14.length}`);
  assert.ok(tiles.length < 2500, `total: ${tiles.length}`);
  // Un punto a 2 km del recorrido está cubierto a zoom 14; uno a 20 km no, pero sí a zoom 9.
  const near = { lat: 40.9 + 500 * 0.0006 + 0.018, lng: -5.7 + 500 * 0.0008 };
  assert.ok(tiles.includes(`14/${lngToTileX(near.lng, 14)}/${latToTileY(near.lat, 14)}`));
  const far = { lat: near.lat + 0.18, lng: near.lng };
  assert.ok(!tiles.includes(`14/${lngToTileX(far.lng, 14)}/${latToTileY(far.lat, 14)}`));
  assert.ok(tiles.includes(`9/${lngToTileX(far.lng, 9)}/${latToTileY(far.lat, 9)}`));
});

test('el estilo local apunta todo al protocolo t4r://', () => {
  const style = buildLocalStyle({
    style: { version: 8, sprite: 'https://x/sprites/ofm', glyphs: 'https://x/fonts/{fontstack}/{range}.pbf', sources: { openmaptiles: { type: 'vector', url: 'https://x/planet' } }, layers: [] },
    sources: { openmaptiles: { template: 'https://x/planet/v1/{z}/{x}/{y}.pbf', minzoom: 0, maxzoom: 14, attribution: 'OSM' } },
    sprites: [{ id: 'default', url: 'https://x/sprites/ofm' }], glyphs: 'https://x/fonts/{fontstack}/{range}.pbf',
  });
  assert.deepEqual(style.sources.openmaptiles.tiles, ['t4r://tiles/openmaptiles/{z}/{x}/{y}']);
  assert.equal(style.glyphs, 't4r://glyphs/{fontstack}/{range}');
  assert.equal(style.sprite, 't4r://sprite/default');
});
