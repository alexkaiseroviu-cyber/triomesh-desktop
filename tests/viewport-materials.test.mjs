import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCubeMesh } from '../src/engine/mesh-core.ts';
import { createMaterial, updateMaterialProperties } from '../src/engine/materials.ts';
import { addShaderNode, connectShaderNodes } from '../src/engine/shader.ts';
import { createTextureAsset } from '../src/engine/textures.ts';
import { applyMaterialGroups, createViewportMaterials } from '../src/viewport-materials.ts';

test('viewport materials apply PBR properties and explicit missing texture fallback', () => {
  const material = updateMaterialProperties(createMaterial(), { baseColor: [0.2, 0.4, 0.6, 0.5], metallic: 0.8, roughness: 0.2, emissionColor: [1, 0, 0, 1], emissionStrength: 2, texture: 'missing-texture' });
  const object = { materialSlots: [material.id] };
  const result = createViewportMaterials(object, [material], []);
  assert.equal(result.materials.length, 1);
  const standard = result.materials[0];
  assert.ok(standard instanceof THREE.MeshStandardMaterial);
  assert.equal(standard.metalness, 0.8);
  assert.equal(standard.roughness, 0.2);
  assert.equal(standard.transparent, true);
  assert.equal(standard.opacity, 0.5);
  assert.equal(standard.emissiveIntensity, 2);
  assert.ok(result.missingAssets.includes('missing-texture'));
});

test('custom shader graphs create real Three.js shader materials', () => {
  let graph = addShaderNode(createMaterial().shaderGraph, 'emission');
  const emission = graph.nodes.find(node => node.type === 'emission');
  const output = graph.nodes.find(node => node.type === 'materialOutput');
  graph = connectShaderNodes(graph, { fromNode: emission.id, fromSocket: 'Emission', toNode: output.id, toSocket: 'Surface' });
  const material = { ...createMaterial(), shaderGraph: graph };
  const result = createViewportMaterials({ materialSlots: [material.id] }, [material], []);
  assert.ok(result.materials[0] instanceof THREE.ShaderMaterial);
  assert.match(result.materials[0].fragmentShader, /gl_FragColor/);
});

test('texture loader assigns color and normal maps and geometry groups use face assignments', () => {
  const asset = createTextureAsset('Albedo', 'textures/albedo.png');
  const material = updateMaterialProperties(createMaterial(), { texture: asset.id, normalTexture: asset.id });
  const texture = new THREE.Texture();
  const result = createViewportMaterials({ materialSlots: [material.id] }, [material], [asset], id => id === asset.id ? texture : null);
  assert.equal(result.materials[0].map, texture);
  assert.equal(result.materials[0].normalMap, texture);
  assert.equal(result.missingAssets.length, 0);
  const mesh = createCubeMesh();
  const object = { mesh, materialSlots: [material.id, createMaterial().id], faceMaterials: { [mesh.faceIds[0]]: 1 } };
  const geometry = new THREE.BoxGeometry();
  geometry.setIndex([...Array(36).keys()]);
  applyMaterialGroups(geometry, mesh, object, mesh.faceIds, 2);
  assert.equal(geometry.groups.length, mesh.faces.length);
  assert.equal(geometry.groups[0].materialIndex, 1);
  assert.equal(geometry.groups.reduce((sum, group) => sum + group.count, 0), 36);
});
