import test from 'node:test';
import assert from 'node:assert/strict';
import { createCubeMesh } from '../src/engine/mesh-core.ts';
import { projectUv } from '../src/engine/uv.ts';
import { parseProjectText, serializeProjectV1 } from '../src/project-format.ts';

test('UV layers survive project save and reopen with mesh geometry intact', () => {
  const mesh = createCubeMesh();
  const uvLayers = [projectUv(mesh, 'cube')];
  const object = { id: 1, name: 'Cube', kind: 'box', visible: true, color: '#A0A0A2', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], mesh, uvLayers };
  const { file } = serializeProjectV1({ name: 'UV', objects: [object], selectedId: 1 });
  assert.equal(file.scene.objects[0].uvLayers.length, 1);
  const parsed = parseProjectText(JSON.stringify(file));
  assert.deepEqual(parsed.project.objects[0].uvLayers, uvLayers);
  assert.deepEqual(parsed.project.objects[0].mesh, mesh);
});

test('invalid UV data is rejected during project import', () => {
  const mesh = createCubeMesh();
  const object = { id: 1, name: 'Cube', kind: 'box', visible: true, color: '#A0A0A2', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], mesh, uvLayers: [{ name: 'bad', coordinates: [], faces: [[0]] }] };
  const { file } = serializeProjectV1({ name: 'Bad UV', objects: [object], selectedId: 1 });
  assert.throws(() => parseProjectText(JSON.stringify(file)), /UV/i);
});
