import test from 'node:test';
import assert from 'node:assert/strict';
import { createMaterial, updateMaterialProperties } from '../src/engine/materials.ts';
import { createTextureAsset } from '../src/engine/textures.ts';
import { parseProjectText, serializeProjectV1 } from '../src/project-format.ts';

test('texture assets and material references round-trip without embedding image bytes', () => {
  const asset = createTextureAsset('Albedo', 'textures/albedo.png');
  const material = updateMaterialProperties(createMaterial(), { texture: asset.id });
  const { file } = serializeProjectV1({ name: 'Textured', objects: [], selectedId: 0, materials: [material], textures: [asset] });
  assert.equal(file.scene.textures[0].uri, 'textures/albedo.png');
  assert.equal('data' in file.scene.textures[0], false);
  const parsed = parseProjectText(JSON.stringify(file));
  assert.deepEqual(parsed.project.textures, [asset]);
  assert.equal(parsed.project.materials[0].properties.texture, asset.id);
});

test('unsafe texture references are rejected during import', () => {
  const asset = createTextureAsset('Albedo', 'textures/albedo.png');
  const { file } = serializeProjectV1({ name: 'Bad', objects: [], selectedId: 0, textures: [asset] });
  file.scene.textures[0].uri = '../outside.png';
  assert.throws(() => parseProjectText(JSON.stringify(file)), /texture/i);
});
