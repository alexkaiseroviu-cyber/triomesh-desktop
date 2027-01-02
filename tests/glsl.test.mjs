import test from 'node:test';
import assert from 'node:assert/strict';
import { addShaderNode, connectShaderNodes, createShaderGraph } from '../src/engine/shader.ts';
import { generateShader } from '../src/engine/glsl.ts';

test('default graph generates a complete Three.js shader', () => {
  const result = generateShader(createShaderGraph());
  assert.match(result.vertexShader, /gl_Position/);
  assert.match(result.fragmentShader, /gl_FragColor/);
  assert.match(result.fragmentShader, /Sample/);
});

test('texture, noise, mapping and mix nodes generate real GLSL operations', () => {
  let graph = addShaderNode(createShaderGraph(), 'imageTexture');
  const image = graph.nodes.find(node => node.type === 'imageTexture');
  const principled = graph.nodes.find(node => node.type === 'principled');
  graph = { ...graph, nodes: graph.nodes.map(node => node.id === image.id ? { ...node, image: 'asset-id' } : node) };
  graph = connectShaderNodes(graph, { fromNode: image.id, fromSocket: 'Color', toNode: principled.id, toSocket: 'Base Color' });
  graph = addShaderNode(graph, 'noiseTexture');
  const noise = graph.nodes.find(node => node.type === 'noiseTexture');
  graph = connectShaderNodes(graph, { fromNode: noise.id, fromSocket: 'Fac', toNode: principled.id, toSocket: 'Roughness' });
  const result = generateShader(graph);
  assert.match(result.fragmentShader, /texture2D/);
  assert.match(result.fragmentShader, /triomesh_noise_fbm/);
  assert.equal(result.textures['tex_' + image.id.replace(/[^a-zA-Z0-9_]/g, '_')], 'asset-id');
});

test('mix shader generation includes shader mixing and rejects missing output', () => {
  let graph = addShaderNode(createShaderGraph(), 'mixShader');
  const mix = graph.nodes.find(node => node.type === 'mixShader');
  const output = graph.nodes.find(node => node.type === 'materialOutput');
  const principled = graph.nodes.find(node => node.type === 'principled');
  graph = connectShaderNodes(graph, { fromNode: principled.id, fromSocket: 'BSDF', toNode: mix.id, toSocket: 'Shader1' });
  graph = connectShaderNodes(graph, { fromNode: mix.id, fromSocket: 'Shader', toNode: output.id, toSocket: 'Surface' });
  assert.throws(() => generateShader(graph), /Shader2|connected/i);
  const emission = addShaderNode(graph, 'emission');
  graph = emission;
  const emissionNode = graph.nodes.find(node => node.type === 'emission');
  graph = connectShaderNodes(graph, { fromNode: emissionNode.id, fromSocket: 'Emission', toNode: mix.id, toSocket: 'Shader2' });
  assert.match(generateShader(graph).fragmentShader, /mix\(/);
});
