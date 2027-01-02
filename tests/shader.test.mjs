import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addShaderNode, connectShaderNodes, createShaderGraph, createShaderNode, disconnectShaderNodes,
  duplicateShaderNode, evaluateShaderGraph, moveShaderNode, parseShaderGraph, removeShaderNode,
  serializeShaderGraph, validateShaderGraph,
} from '../src/engine/shader.ts';

test('default graph connects Principled BSDF to Material Output', () => {
  const graph = createShaderGraph();
  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.connections.length, 1);
  assert.doesNotThrow(() => validateShaderGraph(graph));
  const result = evaluateShaderGraph(graph);
  assert.deepEqual(result.color, [0.8, 0.8, 0.8, 1]);
  assert.equal(result.metallic, 0);
  assert.equal(result.roughness, 0.5);
});

test('node creation, movement, duplication and deletion are immutable', () => {
  const graph = createShaderGraph();
  const withNoise = addShaderNode(graph, 'noiseTexture', [100, 200]);
  assert.equal(withNoise.nodes.length, 3);
  assert.equal(graph.nodes.length, 2);
  const noise = withNoise.nodes.find(node => node.type === 'noiseTexture');
  const moved = moveShaderNode(withNoise, noise.id, [300, 400]);
  assert.deepEqual(moved.nodes.find(node => node.id === noise.id).position, [300, 400]);
  const duplicated = duplicateShaderNode(moved, noise.id);
  assert.equal(duplicated.nodes.length, 4);
  assert.notEqual(duplicated.nodes.at(-1).id, noise.id);
  const removed = removeShaderNode(duplicated, noise.id);
  assert.equal(removed.nodes.length, 3);
  assert.ok(removed.connections.every(connection => connection.fromNode !== noise.id && connection.toNode !== noise.id));
});

test('connections validate socket direction, types, duplicates and cycles', () => {
  let graph = createShaderGraph();
  graph = addShaderNode(graph, 'noiseTexture');
  const noiseNode = graph.nodes.find(node => node.type === 'noiseTexture');
  const principled = graph.nodes.find(node => node.type === 'principled');
  graph = connectShaderNodes(graph, { fromNode: noiseNode.id, fromSocket: 'Color', toNode: principled.id, toSocket: 'Base Color' });
  assert.equal(graph.connections.length, 2);
  assert.throws(() => connectShaderNodes(graph, { fromNode: principled.id, fromSocket: 'BSDF', toNode: noiseNode.id, toSocket: 'Vector' }));
  assert.throws(() => connectShaderNodes(graph, { fromNode: noiseNode.id, fromSocket: 'Color', toNode: principled.id, toSocket: 'Base Color' }));
  assert.throws(() => connectShaderNodes(graph, { fromNode: noiseNode.id, fromSocket: 'Color', toNode: principled.id, toSocket: 'Metallic' }));
  graph = addShaderNode(graph, 'mixShader');
  const mix = graph.nodes.find(node => node.type === 'mixShader');
  graph = connectShaderNodes(graph, { fromNode: principled.id, fromSocket: 'BSDF', toNode: mix.id, toSocket: 'Shader1' });
  assert.throws(() => connectShaderNodes(graph, { fromNode: mix.id, fromSocket: 'Shader', toNode: mix.id, toSocket: 'Shader2' }));
  graph = disconnectShaderNodes(graph, graph.connections[0].id);
  assert.equal(graph.connections.length, 2);
});

test('mix shader and texture nodes evaluate deterministically with missing asset reporting', () => {
  let graph = createShaderGraph();
  const output = graph.nodes.find(node => node.type === 'materialOutput');
  const principled = graph.nodes.find(node => node.type === 'principled');
  graph = removeShaderNode(graph, principled.id);
  const emission = addShaderNode(graph, 'emission');
  graph = emission;
  const emissionNode = graph.nodes.find(node => node.type === 'emission');
  graph = connectShaderNodes(graph, { fromNode: emissionNode.id, fromSocket: 'Emission', toNode: output.id, toSocket: 'Surface' });
  const first = evaluateShaderGraph(graph);
  const second = evaluateShaderGraph(graph);
  assert.deepEqual(first, second);
  assert.ok(first.emission[0] > 0);
  let textured = addShaderNode(createShaderGraph(), 'imageTexture');
  const image = textured.nodes.find(node => node.type === 'imageTexture');
  const texturedPrincipled = textured.nodes.find(node => node.type === 'principled');
  textured = { ...textured, nodes: textured.nodes.map(node => node.id === image.id ? { ...node, image: 'texture-missing' } : node) };
  textured = connectShaderNodes(textured, { fromNode: image.id, fromSocket: 'Color', toNode: texturedPrincipled.id, toSocket: 'Base Color' });
  const result = evaluateShaderGraph(textured, { uv: [0.25, 0.75] });
  assert.ok(result.missingAssets.includes('texture-missing'));
});

test('graph serialization rejects malformed data and preserves valid graphs', () => {
  const graph = createShaderGraph();
  const text = serializeShaderGraph(graph);
  assert.deepEqual(parseShaderGraph(text), graph);
  assert.throws(() => parseShaderGraph('{bad json'));
  assert.throws(() => parseShaderGraph(JSON.stringify({ nodes: [], connections: [{ id: 'bad' }] })));
});

test('all production node types can be created and validated', () => {
  const types = ['principled', 'diffuse', 'emission', 'transparent', 'mixShader', 'imageTexture', 'noiseTexture', 'colorRamp', 'normalMap', 'uvCoordinates', 'mapping', 'materialOutput'];
  let graph = createShaderGraph();
  for (const type of types) graph = addShaderNode(graph, type);
  assert.equal(graph.nodes.length, 14);
  assert.doesNotThrow(() => validateShaderGraph(graph));
  assert.throws(() => createShaderNode('unsupported'));
});
