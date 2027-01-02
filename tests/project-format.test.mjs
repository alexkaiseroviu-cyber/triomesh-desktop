import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCubeMesh } from '../src/engine/mesh-core.ts';
import { createModifier } from '../src/engine/modifiers.ts';
import {
  ensureObjectUids, isUuid, parseProjectFile, parseProjectText, serializeProjectV1,
} from '../src/project-format.ts';

const UUID_RE = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;

const project = {
  name: 'Studio Test',
  selectedId: 2,
  objects: [
    { id: 1, name: 'Cube', kind: 'box', visible: true, color: '#A0A0A2', position: [0, 0.76, 0], rotation: [0, 0, 0], scale: [1, 1, 1], mesh: createCubeMesh(1.5) },
    { id: 2, name: 'Sphere', kind: 'sphere', visible: false, color: '#8A5CF6', position: [2, 1, -3], rotation: [0.1, 0.2, 0.3], scale: [1, 2, 1] },
  ],
};

// Shape produced by the iOS app (Swift JSONEncoder, uppercase UUID strings, {x,y,z} vectors).
const iosFile = {
  format: 'triomesh-project',
  version: 1,
  metadata: { selectedObjectID: '6F1C2D3E-4B5A-4C6D-8E7F-9A0B1C2D3E4F' },
  scene: {
    objects: [
      { id: '0A1B2C3D-4E5F-4A6B-8C7D-8E9F0A1B2C3D', name: 'Cube', kind: 'box', position: { x: 0, y: 0.76, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
      { id: '6F1C2D3E-4B5A-4C6D-8E7F-9A0B1C2D3E4F', name: 'Cone', kind: 'cone', position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 1.57, z: 0 }, scale: { x: 2, y: 2, z: 2 } },
    ],
  },
};

const legacyFile = {
  schemaVersion: 1,
  name: 'Legacy Project',
  selectedId: 7,
  objects: [
    { id: 3, name: 'Cube', kind: 'box', visible: true, color: '#A0A0A2', position: [0, 0.76, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    { id: 7, name: 'Cone', kind: 'cone', visible: true, color: '#A0A0A2', position: [1, 1, 1], rotation: [0, 0, 0], scale: [1, 1, 1] },
  ],
};

test('v1 export writes the shared triomesh-project v1 envelope', () => {
  const { file } = serializeProjectV1(project, new Date('2026-12-17T00:00:00Z'));
  assert.equal(file.format, 'triomesh-project');
  assert.equal(file.version, 1);
  assert.equal(file.metadata.name, 'Studio Test');
  assert.equal(file.metadata.modifiedAt, '2026-12-17T00:00:00.000Z');
  assert.equal(file.scene.objects.length, 2);
  for (const object of file.scene.objects) {
    assert.match(object.id, UUID_RE);
    for (const key of ['position', 'rotation', 'scale']) {
      assert.deepEqual(Object.keys(object[key]).sort(), ['x', 'y', 'z']);
    }
  }
  assert.equal(new Set(file.scene.objects.map(o => o.id)).size, 2);
  assert.equal(file.metadata.selectedObjectID, file.scene.objects[1].id);
  assert.deepEqual(file.scene.objects[1].position, { x: 2, y: 1, z: -3 });
  assert.equal(file.scene.objects[1].visible, false);
  assert.equal(file.scene.objects[1].color, '#8A5CF6');
  assert.ok(file.scene.objects[0].mesh);
  assert.equal('schemaVersion' in file, false);

  // Top-level keys allowed by engine/project-format.schema.json.
  const schema = JSON.parse(readFileSync(new URL('../engine/project-format.schema.json', import.meta.url), 'utf8'));
  for (const key of schema.required) assert.ok(key in file, `missing required key ${key}`);
  for (const key of Object.keys(file)) assert.ok(key in schema.properties, `unexpected key ${key}`);
  assert.equal(schema.properties.format.const, file.format);
  assert.equal(schema.properties.version.const, file.version);
});

test('v1 export assigns stable UUIDs and v1 round-trips through import', () => {
  const { file, objects } = serializeProjectV1(project);
  assert.ok(objects.every(o => isUuid(o.uid)));
  const again = serializeProjectV1({ ...project, objects }).file;
  assert.deepEqual(again.scene.objects.map(o => o.id), file.scene.objects.map(o => o.id));

  const parsed = parseProjectText(JSON.stringify(file));
  assert.equal(parsed.source, 'v1');
  assert.equal(parsed.project.name, 'Studio Test');
  assert.deepEqual(parsed.project.objects.map(o => o.name), ['Cube', 'Sphere']);
  assert.deepEqual(parsed.project.objects[1].position, [2, 1, -3]);
  assert.deepEqual(parsed.project.objects[1].rotation, [0.1, 0.2, 0.3]);
  assert.equal(parsed.project.objects[1].visible, false);
  assert.equal(parsed.project.objects[1].color, '#8A5CF6');
  assert.deepEqual(parsed.project.objects[0].mesh, project.objects[0].mesh);
  const selected = parsed.project.objects.find(o => o.id === parsed.project.selectedId);
  assert.equal(selected.name, 'Sphere');

  const reexported = serializeProjectV1(parsed.project).file;
  assert.deepEqual(reexported.scene.objects.map(o => o.id), file.scene.objects.map(o => o.id));
});

test('v1 import accepts files written by the iOS app', () => {
  const { project: parsed, source } = parseProjectFile(iosFile);
  assert.equal(source, 'v1');
  assert.equal(parsed.name, 'Imported Project');
  assert.deepEqual(parsed.objects.map(o => [o.id, o.kind, o.uid]), [
    [1, 'box', '0A1B2C3D-4E5F-4A6B-8C7D-8E9F0A1B2C3D'],
    [2, 'cone', '6F1C2D3E-4B5A-4C6D-8E7F-9A0B1C2D3E4F'],
  ]);
  assert.deepEqual(parsed.objects[1].position, [1, 2, 3]);
  assert.equal(parsed.objects[0].visible, true);
  assert.equal(parsed.selectedId, 2);
});

test('legacy schemaVersion 1 files still import and re-export as v1', () => {
  const { project: parsed, source } = parseProjectFile(legacyFile);
  assert.equal(source, 'legacy');
  assert.equal(parsed.name, 'Legacy Project');
  assert.deepEqual(parsed.objects.map(o => o.id), [3, 7]);
  assert.equal(parsed.selectedId, 7);
  const { file } = serializeProjectV1(parsed);
  assert.equal(file.format, 'triomesh-project');
  assert.equal(file.metadata.selectedObjectID, file.scene.objects[1].id);
});

test('invalid files are rejected', () => {
  assert.throws(() => parseProjectFile({ format: 'triomesh-project', version: 2, scene: { objects: [] } }));
  assert.throws(() => parseProjectFile({ ...iosFile, scene: { objects: [{ ...iosFile.scene.objects[0], id: 'not-a-uuid' }] } }));
  assert.throws(() => parseProjectFile({ ...iosFile, scene: { objects: [iosFile.scene.objects[0], iosFile.scene.objects[0]] } }));
  assert.throws(() => parseProjectFile({ ...iosFile, scene: { objects: [{ ...iosFile.scene.objects[0], scale: { x: 0, y: 1, z: 1 } }] } }));
  assert.throws(() => parseProjectFile({ ...iosFile, scene: { objects: [{ ...iosFile.scene.objects[0], position: [0, 0, 0] }] } }));
  assert.throws(() => parseProjectFile({ nope: true }));
  assert.throws(() => parseProjectFile({ schemaVersion: 1, name: 'x', objects: [{ id: 1 }], selectedId: 1 }));
  assert.throws(() => parseProjectText('{not json'));
});

test('modifier stacks round-trip without changing existing project fields', () => {
  const modifier = { ...createModifier('mirror'), id: '11111111-1111-4111-8111-111111111111' };
  const source = { ...project, objects: [{ ...project.objects[0], modifiers: [modifier] }, project.objects[1]] };
  const { file } = serializeProjectV1(source);
  assert.deepEqual(file.scene.objects[0].modifiers, [modifier]);
  const parsed = parseProjectText(JSON.stringify(file));
  assert.deepEqual(parsed.project.objects[0].modifiers, [modifier]);
  assert.equal(parsed.project.objects[1].modifiers, undefined);
  assert.throws(() => parseProjectFile({ ...file, scene: { objects: [{ ...file.scene.objects[0], modifiers: [{ ...modifier, params: { axis: 'bad', merge: true } }] }] } }));
});

test('ensureObjectUids replaces missing or duplicate UUIDs', () => {
  const dup = '11111111-1111-4111-8111-111111111111';
  const result = ensureObjectUids([
    { ...project.objects[0], uid: dup },
    { ...project.objects[1], uid: dup },
    { ...project.objects[1], id: 3 },
  ]);
  assert.equal(result[0].uid, dup.toUpperCase());
  assert.equal(new Set(result.map(o => o.uid)).size, 3);
  assert.ok(result.every(o => isUuid(o.uid)));
});
