import test from 'node:test';
import assert from 'node:assert/strict';
import { createMaterial, updateMaterialProperties } from '../src/engine/materials.ts';
import { addShaderNode, connectShaderNodes } from '../src/engine/shader.ts';
import {
  createTextureAsset, findTextureAsset, materialTextureReferences, resolveTextureReference,
  validateTextureAsset, validateTextureBytes,
} from '../src/engine/textures.ts';

test('texture assets use safe portable relative references', () => {
  const asset = createTextureAsset('Albedo', 'textures/albedo.png');
  assert.equal(asset.uri, 'textures/albedo.png');
  assert.doesNotThrow(() => validateTextureAsset(asset));
  assert.equal(resolveTextureReference('./textures/albedo.png'), 'textures/albedo.png');
  for (const path of ['../secret.png', '/etc/passwd', 'C:\\secret.png', 'https://example.com/a.png', 'textures/../secret.png', 'textures/null\0.png']) {
    assert.throws(() => resolveTextureReference(path));
  }
  assert.throws(() => validateTextureAsset({ ...asset, uri: 'textures/script.exe' }));
});

test('texture byte validation rejects unsupported and corrupted images', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  assert.equal(validateTextureBytes(png), 'png');
  assert.equal(validateTextureBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpeg');
  assert.throws(() => validateTextureBytes(new Uint8Array([1, 2, 3])));
  assert.throws(() => validateTextureBytes(new Uint8Array(21 * 1024 * 1024)));
});

test('missing assets are explicit and material references include shader images', () => {
  const asset = createTextureAsset('Albedo', 'textures/albedo.png');
  assert.equal(findTextureAsset([asset], asset.id), asset);
  assert.throws(() => findTextureAsset([], 'missing'), /missing/i);
  let material = updateMaterialProperties(createMaterial(), { texture: asset.id, normalTexture: asset.id });
  let graph = addShaderNode(material.shaderGraph, 'imageTexture');
  const image = graph.nodes.find(node => node.type === 'imageTexture');
  const principled = graph.nodes.find(node => node.type === 'principled');
  graph = { ...graph, nodes: graph.nodes.map(node => node.id === image.id ? { ...node, image: asset.id } : node) };
  graph = connectShaderNodes(graph, { fromNode: image.id, fromSocket: 'Color', toNode: principled.id, toSocket: 'Base Color' });
  material = { ...material, shaderGraph: graph };
  assert.deepEqual(new Set(materialTextureReferences(material)), new Set([asset.id, asset.id, asset.id]));
});
