import test from 'node:test';
import assert from 'node:assert/strict';
import { createCubeMesh, createPlaneMesh, analyzeMesh, validateMesh } from '../src/engine/mesh-core.ts';
import {
  applyModifier, createModifier, evaluateModifierStack, updateModifier, validateModifierStack,
} from '../src/engine/modifiers.ts';

test('modifier factories create valid independent defaults', () => {
  const subdivision = createModifier('subdivision');
  const bevel = createModifier('bevel');
  const solidify = createModifier('solidify');
  const mirror = createModifier('mirror');
  const array = createModifier('array');
  assert.equal(subdivision.params.levels, 1);
  assert.equal(bevel.params.width, 0.05);
  assert.equal(solidify.params.thickness, 0.1);
  assert.equal(mirror.params.axis, 'x');
  assert.equal(array.params.count, 2);
  assert.notEqual(subdivision.id, bevel.id);
  assert.doesNotThrow(() => validateModifierStack([subdivision, bevel, solidify, mirror, array]));
  assert.throws(() => createModifier('unknown'));
});

test('subdivision surface evaluates Catmull-Clark topology and preserves face provenance', () => {
  const cube = createCubeMesh();
  const result = applyModifier(cube, createModifier('subdivision'));
  validateMesh(result.mesh);
  assert.equal(result.mesh.faces.length, 24);
  assert.equal(result.faceSources.length, 24);
  assert.ok(result.faceSources.every(id => cube.faceIds.includes(id)));
  assert.equal(analyzeMesh(result.mesh).boundaryEdgeIds.length, 0);
});

test('bevel modifier chamfers all faces without opening the mesh', () => {
  const cube = createCubeMesh();
  const result = applyModifier(cube, createModifier('bevel'));
  validateMesh(result.mesh);
  assert.ok(result.mesh.faces.length > cube.faces.length);
  assert.equal(analyzeMesh(result.mesh).boundaryEdgeIds.length, 0);
  assert.equal(analyzeMesh(result.mesh).nonManifoldEdgeIds.length, 0);
});

test('solidify closes an open plane with inner and boundary faces', () => {
  const plane = createPlaneMesh();
  const result = applyModifier(plane, createModifier('solidify'));
  validateMesh(result.mesh);
  assert.equal(result.mesh.vertices.length, 8);
  assert.equal(result.mesh.faces.length, 6);
  assert.equal(analyzeMesh(result.mesh).boundaryEdgeIds.length, 0);
});

test('mirror duplicates and reverses geometry and can weld the mirror plane', () => {
  const plane = createPlaneMesh();
  const mirrored = applyModifier(plane, createModifier('mirror'));
  validateMesh(mirrored.mesh);
  assert.equal(mirrored.mesh.vertices.length, 8);
  assert.equal(mirrored.mesh.faces.length, 2);
  const weldedPlane = {
    vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
    faces: [[0, 1, 2, 3]],
  };
  const welded = applyModifier(weldedPlane, { ...createModifier('mirror'), params: { axis: 'x', merge: true } });
  validateMesh(welded.mesh);
  assert.equal(welded.mesh.vertices.length, 6);
  assert.equal(welded.mesh.faces.length, 2);
});

test('array repeats geometry with translated stable copies', () => {
  const plane = createPlaneMesh();
  const result = applyModifier(plane, { ...createModifier('array'), params: { count: 3, offset: [2, 0, 0] } });
  validateMesh(result.mesh);
  assert.equal(result.mesh.vertices.length, 12);
  assert.equal(result.mesh.faces.length, 3);
  assert.deepEqual(result.mesh.vertices[4], [1, 0, -1]);
  assert.deepEqual(result.mesh.vertices[8], [3, 0, -1]);
});

test('stack evaluation follows modifier order and update does not mutate entries', () => {
  const plane = createPlaneMesh();
  const array = createModifier('array');
  const mirror = createModifier('mirror');
  const stack = [array, mirror];
  const evaluated = evaluateModifierStack(plane, stack);
  const sequential = applyModifier(applyModifier(plane, array).mesh, mirror);
  assert.deepEqual(evaluated.mesh.vertices, sequential.mesh.vertices);
  const updated = updateModifier(array, { params: { count: 4, offset: [1, 0, 0] } });
  assert.equal(array.params.count, 2);
  assert.equal(updated.params.count, 4);
  assert.throws(() => validateModifierStack([{ ...array, params: { count: 0, offset: [0, 0, 0] } }]));
});
