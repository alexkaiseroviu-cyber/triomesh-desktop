import test from 'node:test';
import assert from 'node:assert/strict';
import { createCubeMesh } from '../src/engine/mesh-core.ts';
import {
  assignMaterial, assignMaterialToFaces, createMaterial, deleteMaterial, duplicateMaterial,
  remapFaceMaterials, reorderMaterialSlots, removeMaterial, renameMaterial, updateMaterialProperties,
  validateMaterial,
} from '../src/engine/materials.ts';
import { evaluateShaderGraph } from '../src/engine/shader.ts';

test('materials have stable IDs, valid defaults and independent duplication', () => {
  const material = createMaterial('Paint');
  assert.match(material.id, /^[0-9a-f-]{36}$/i);
  assert.equal(material.name, 'Paint');
  assert.doesNotThrow(() => validateMaterial(material));
  assert.deepEqual(evaluateShaderGraph(material.shaderGraph).color, [0.8, 0.8, 0.8, 1]);
  const copy = duplicateMaterial(material);
  assert.notEqual(copy.id, material.id);
  assert.equal(copy.name, 'Paint copy');
  assert.notEqual(copy.shaderGraph, material.shaderGraph);
  assert.equal(renameMaterial(material, 'Gloss').name, 'Gloss');
  assert.equal(material.name, 'Paint');
  assert.deepEqual(deleteMaterial([material, copy], material.id).map(item => item.id), [copy.id]);
});

test('material parameters update both inspector values and the Principled graph', () => {
  const material = createMaterial();
  const updated = updateMaterialProperties(material, { baseColor: [0.2, 0.4, 0.6, 1], metallic: 0.7, roughness: 0.25, alpha: 0.8 });
  assert.deepEqual(updated.properties.baseColor, [0.2, 0.4, 0.6, 1]);
  const principled = updated.shaderGraph.nodes.find(node => node.type === 'principled');
  assert.deepEqual(principled.inputs['Base Color'], [0.2, 0.4, 0.6, 1]);
  assert.equal(principled.inputs.Metallic, 0.7);
  assert.equal(evaluateShaderGraph(updated.shaderGraph).alpha, 0.8);
  assert.throws(() => updateMaterialProperties(material, { metallic: 2 }));
  assert.throws(() => updateMaterialProperties(material, { roughness: -1 }));
  assert.throws(() => updateMaterialProperties(material, { baseColor: [1, 0, 0] }));
});

test('object slots support assignment, face assignment, removal and reordering', () => {
  const first = createMaterial('First'), second = createMaterial('Second');
  const mesh = createCubeMesh();
  let object = { mesh, materialSlots: [], faceMaterials: {} };
  object = assignMaterial(object, first.id);
  object = assignMaterial(object, second.id);
  assert.deepEqual(object.materialSlots, [first.id, second.id]);
  object = assignMaterialToFaces(object, [mesh.faceIds[0], mesh.faceIds[1]], 1);
  assert.equal(object.faceMaterials[mesh.faceIds[0]], 1);
  object = reorderMaterialSlots(object, 0, 1);
  assert.deepEqual(object.materialSlots, [second.id, first.id]);
  assert.equal(object.faceMaterials[mesh.faceIds[0]], 0);
  object = removeMaterial(object, first.id);
  assert.deepEqual(object.materialSlots, [second.id]);
  assert.equal(object.faceMaterials[mesh.faceIds[0]], 0);
  assert.throws(() => assignMaterialToFaces(object, [999], 0));
});

test('face assignments follow modifier provenance without mutating the source object', () => {
  const material = createMaterial();
  const mesh = createCubeMesh();
  const object = { mesh, materialSlots: [material.id], faceMaterials: { [mesh.faceIds[0]]: 0 } };
  const remapped = remapFaceMaterials(object, [mesh.faceIds[0], mesh.faceIds[0]], [101, 102]);
  assert.deepEqual(remapped.faceMaterials, { 101: 0, 102: 0 });
  assert.deepEqual(object.faceMaterials, { [mesh.faceIds[0]]: 0 });
});
