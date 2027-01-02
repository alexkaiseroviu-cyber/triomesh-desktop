import test from 'node:test';
import assert from 'node:assert/strict';
import { createCubeMesh, createPlaneMesh } from '../src/engine/mesh-core.ts';
import {
  detectUvBoundaries, detectUvOverlaps, findUvIslands, parseUvLayer, projectUv, selectUvIsland,
  serializeUvLayer, transformUvSelection, validateUvLayer,
} from '../src/engine/uv.ts';

test('cube and planar projections create finite seam-aware UV layers without changing geometry', () => {
  const cube = createCubeMesh();
  const before = JSON.stringify(cube);
  for (const projection of ['cube', 'planar', 'cylindrical', 'spherical', 'smart', 'unwrap']) {
    const layer = projectUv(cube, projection);
    validateUvLayer(layer);
    assert.equal(layer.faces.length, cube.faces.length);
    assert.ok(layer.coordinates.every(coordinate => coordinate.uv.every(Number.isFinite)));
    assert.ok(layer.coordinates.every(coordinate => coordinate.uv.every(value => value >= 0 && value <= 1)));
  }
  assert.equal(JSON.stringify(cube), before);
});

test('UV transforms affect only selected coordinates and support translation rotation and scale', () => {
  const layer = projectUv(createPlaneMesh(), 'planar');
  const selected = [layer.faces[0][0]];
  const moved = transformUvSelection(layer, selected, { translate: [0.25, -0.1] });
  assert.notDeepEqual(moved.coordinates[selected[0]].uv, layer.coordinates[selected[0]].uv);
  assert.deepEqual(moved.coordinates[layer.faces[0][1]].uv, layer.coordinates[layer.faces[0][1]].uv);
  const rotated = transformUvSelection(layer, selected, { rotate: Math.PI / 2 });
  const scaled = transformUvSelection(layer, selected, { scale: 2 });
  validateUvLayer(rotated); validateUvLayer(scaled);
  assert.throws(() => transformUvSelection(layer, selected, { translate: [NaN, 0] }));
});

test('islands, selection, boundaries and overlaps are derived from UV topology', () => {
  const plane = projectUv(createPlaneMesh(), 'planar');
  assert.equal(findUvIslands(plane).length, 1);
  assert.ok(selectUvIsland(plane, plane.faces[0][0]).length >= 4);
  assert.equal(detectUvBoundaries(plane).length, 4);
  assert.equal(detectUvOverlaps(plane).length, 0);
  const overlapping = {
    ...plane,
    coordinates: [...plane.coordinates, ...plane.coordinates.map(coordinate => ({ ...coordinate, uv: [...coordinate.uv] }))],
    faces: [plane.faces[0], plane.faces[0].map(index => index + plane.coordinates.length)],
  };
  assert.ok(detectUvOverlaps(overlapping).length > 0);
  assert.equal(findUvIslands(overlapping).length, 2);
});

test('UV layers validate and serialize safely', () => {
  const layer = projectUv(createPlaneMesh(), 'planar');
  assert.deepEqual(parseUvLayer(serializeUvLayer(layer)), layer);
  assert.throws(() => validateUvLayer({ ...layer, coordinates: [{ uv: [NaN, 0], sourceVertexId: 1 }] }));
  assert.throws(() => parseUvLayer('{bad'));
});
