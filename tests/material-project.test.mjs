import test from 'node:test';
import assert from 'node:assert/strict';
import { createCubeMesh } from '../src/engine/mesh-core.ts';
import { createMaterial } from '../src/engine/materials.ts';
import { parseProjectText, serializeProjectV1 } from '../src/project-format.ts';

test('materials, slots and face assignments round-trip through project v1', () => {
  const material = createMaterial('Round Trip');
  const mesh = createCubeMesh();
  const object = {
    id: 1, name: 'Cube', kind: 'box', visible: true, color: '#A0A0A2',
    position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], mesh,
    materialSlots: [material.id], faceMaterials: { [mesh.faceIds[0]]: 0 },
  };
  const { file } = serializeProjectV1({ name: 'Materials', objects: [object], selectedId: 1, materials: [material] });
  assert.equal(file.scene.materials.length, 1);
  assert.deepEqual(file.scene.objects[0].materialSlots, [material.id]);
  assert.equal(file.scene.objects[0].faceMaterials[mesh.faceIds[0]], 0);
  const parsed = parseProjectText(JSON.stringify(file));
  assert.equal(parsed.project.materials[0].id, material.id);
  assert.deepEqual(parsed.project.objects[0].materialSlots, [material.id]);
  assert.equal(parsed.project.objects[0].faceMaterials[mesh.faceIds[0]], 0);
  assert.equal(parsed.project.objects[0].mesh.faces.length, mesh.faces.length);
});

test('invalid material references are rejected instead of silently discarded', () => {
  const material = createMaterial();
  const mesh = createCubeMesh();
  const object = {
    id: 1, name: 'Cube', kind: 'box', visible: true, color: '#A0A0A2',
    position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], mesh,
    materialSlots: ['00000000-0000-4000-8000-000000000000'], faceMaterials: { [mesh.faceIds[0]]: 0 },
  };
  const { file } = serializeProjectV1({ name: 'Bad', objects: [object], selectedId: 1, materials: [material] });
  assert.throws(() => parseProjectText(JSON.stringify(file)), /material/i);
});
