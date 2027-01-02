export type Color = [number, number, number, number];
export type Vector3 = [number, number, number];
export type ShaderValue = number | string | boolean | Vector3 | Color;
export type SocketType = 'color' | 'vector' | 'float' | 'shader' | 'texture';
export type ShaderNodeType = 'principled' | 'diffuse' | 'emission' | 'transparent' | 'mixShader' | 'imageTexture' | 'noiseTexture' | 'colorRamp' | 'normalMap' | 'uvCoordinates' | 'mapping' | 'materialOutput';

export type ShaderSocketDefinition = { name: string; type: SocketType; defaultValue?: ShaderValue };
export type ShaderNode = {
  id: string;
  type: ShaderNodeType;
  name: string;
  position: [number, number];
  inputs: Record<string, ShaderValue>;
  image?: string;
  ramp?: { position: number; color: Color }[];
};
export type ShaderConnection = { id: string; fromNode: string; fromSocket: string; toNode: string; toSocket: string };
export type ShaderGraph = { nodes: ShaderNode[]; connections: ShaderConnection[] };
export type ShaderSample = {
  color: Color;
  alpha: number;
  metallic: number;
  roughness: number;
  emission: Color;
  normal?: Vector3;
};
export type ShaderEvaluation = ShaderSample & { missingAssets: string[] };
export type ShaderEvaluationContext = {
  uv?: [number, number];
  position?: Vector3;
  sampleTexture?: (id: string, uv: [number, number]) => Color;
};

type NodeDefinition = { inputs: ShaderSocketDefinition[]; outputs: ShaderSocketDefinition[] };
const color = (r: number, g: number, b: number, a = 1): Color => [r, g, b, a];
const vector = (x: number, y: number, z: number): Vector3 => [x, y, z];
const definitions: Record<ShaderNodeType, NodeDefinition> = {
  principled: {
    inputs: [
      { name: 'Base Color', type: 'color', defaultValue: color(0.8, 0.8, 0.8) },
      { name: 'Metallic', type: 'float', defaultValue: 0 },
      { name: 'Roughness', type: 'float', defaultValue: 0.5 },
      { name: 'Specular', type: 'float', defaultValue: 0.5 },
      { name: 'Emission Color', type: 'color', defaultValue: color(0, 0, 0) },
      { name: 'Emission Strength', type: 'float', defaultValue: 0 },
      { name: 'Alpha', type: 'float', defaultValue: 1 },
      { name: 'Normal', type: 'vector', defaultValue: vector(0, 0, 1) },
    ],
    outputs: [{ name: 'BSDF', type: 'shader' }],
  },
  diffuse: { inputs: [{ name: 'Color', type: 'color', defaultValue: color(0.8, 0.8, 0.8) }], outputs: [{ name: 'BSDF', type: 'shader' }] },
  emission: {
    inputs: [{ name: 'Color', type: 'color', defaultValue: color(1, 1, 1) }, { name: 'Strength', type: 'float', defaultValue: 1 }],
    outputs: [{ name: 'Emission', type: 'shader' }],
  },
  transparent: { inputs: [{ name: 'Color', type: 'color', defaultValue: color(1, 1, 1) }], outputs: [{ name: 'BSDF', type: 'shader' }] },
  mixShader: {
    inputs: [{ name: 'Fac', type: 'float', defaultValue: 0.5 }, { name: 'Shader1', type: 'shader' }, { name: 'Shader2', type: 'shader' }],
    outputs: [{ name: 'Shader', type: 'shader' }],
  },
  imageTexture: { inputs: [{ name: 'Vector', type: 'vector', defaultValue: vector(0, 0, 0) }], outputs: [{ name: 'Color', type: 'color' }, { name: 'Alpha', type: 'float' }] },
  noiseTexture: {
    inputs: [
      { name: 'Vector', type: 'vector', defaultValue: vector(0, 0, 0) }, { name: 'Scale', type: 'float', defaultValue: 5 },
      { name: 'Detail', type: 'float', defaultValue: 2 }, { name: 'Roughness', type: 'float', defaultValue: 0.5 },
    ],
    outputs: [{ name: 'Color', type: 'color' }, { name: 'Fac', type: 'float' }],
  },
  colorRamp: { inputs: [{ name: 'Fac', type: 'float', defaultValue: 0.5 }], outputs: [{ name: 'Color', type: 'color' }, { name: 'Alpha', type: 'float' }] },
  normalMap: { inputs: [{ name: 'Color', type: 'color', defaultValue: color(0.5, 0.5, 1) }, { name: 'Strength', type: 'float', defaultValue: 1 }], outputs: [{ name: 'Normal', type: 'vector' }] },
  uvCoordinates: { inputs: [], outputs: [{ name: 'UV', type: 'vector' }] },
  mapping: {
    inputs: [
      { name: 'Vector', type: 'vector', defaultValue: vector(0, 0, 0) }, { name: 'Location', type: 'vector', defaultValue: vector(0, 0, 0) },
      { name: 'Rotation', type: 'vector', defaultValue: vector(0, 0, 0) }, { name: 'Scale', type: 'vector', defaultValue: vector(1, 1, 1) },
    ],
    outputs: [{ name: 'Vector', type: 'vector' }],
  },
  materialOutput: { inputs: [{ name: 'Surface', type: 'shader' }], outputs: [] },
};

const labels: Record<ShaderNodeType, string> = {
  principled: 'Principled BSDF', diffuse: 'Diffuse BSDF', emission: 'Emission', transparent: 'Transparent',
  mixShader: 'Mix Shader', imageTexture: 'Image Texture', noiseTexture: 'Noise Texture', colorRamp: 'Color Ramp',
  normalMap: 'Normal Map', uvCoordinates: 'UV Coordinates', mapping: 'Mapping', materialOutput: 'Material Output',
};

function makeId(prefix: string): string {
  const cryptoApi = globalThis.crypto;
  const id = cryptoApi && typeof cryptoApi.randomUUID === 'function' ? cryptoApi.randomUUID() : `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${id}`;
}

function cloneValue<T extends ShaderValue>(value: T): T {
  return (Array.isArray(value) ? [...value] : value) as T;
}

function finite(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }
function clamp(value: number, min = 0, max = 1): number { return Math.max(min, Math.min(max, value)); }
function asColor(value: unknown): Color {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(finite)) throw new Error('Expected an RGBA color');
  return [...value.map(component => clamp(component))] as Color;
}
function asVector(value: unknown): Vector3 {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(finite)) throw new Error('Expected a three-component vector');
  return [...value] as Vector3;
}
function asFloat(value: unknown): number {
  if (!finite(value)) throw new Error('Expected a finite number');
  return value;
}
function isShaderSample(value: unknown): value is ShaderSample {
  return !!value && typeof value === 'object' && Array.isArray((value as ShaderSample).color) && typeof (value as ShaderSample).alpha === 'number';
}

export function shaderInputDefinitions(node: ShaderNode): ShaderSocketDefinition[] { return definitions[node.type].inputs; }
export function shaderOutputDefinitions(node: ShaderNode): ShaderSocketDefinition[] { return definitions[node.type].outputs; }

export function createShaderNode(type: ShaderNodeType, position: [number, number] = [0, 0]): ShaderNode {
  const definition = definitions[type];
  if (!definition) throw new Error(`Unsupported shader node: ${String(type)}`);
  if (!Array.isArray(position) || position.length !== 2 || !position.every(finite)) throw new Error('Node position must be finite');
  const inputs: Record<string, ShaderValue> = {};
  for (const input of definition.inputs) if (input.defaultValue !== undefined) inputs[input.name] = cloneValue(input.defaultValue);
  return { id: makeId(type), type, name: labels[type], position: [position[0], position[1]], inputs };
}

export function createShaderGraph(): ShaderGraph {
  const principled = createShaderNode('principled', [0, 0]);
  const output = createShaderNode('materialOutput', [420, 0]);
  return {
    nodes: [principled, output],
    connections: [{ id: makeId('connection'), fromNode: principled.id, fromSocket: 'BSDF', toNode: output.id, toSocket: 'Surface' }],
  };
}

function nodeById(graph: ShaderGraph, id: string): ShaderNode {
  const node = graph.nodes.find(item => item.id === id);
  if (!node) throw new Error(`Shader node does not exist: ${id}`);
  return node;
}

function socketDefinition(node: ShaderNode, name: string, output: boolean): ShaderSocketDefinition {
  const definition = definitions[node.type];
  const socket = (output ? definition.outputs : definition.inputs).find(item => item.name === name);
  if (!socket) throw new Error(`Socket ${name} does not exist on ${node.name}`);
  return socket;
}

function assertAcyclic(graph: ShaderGraph): void {
  const adjacency = new Map<string, string[]>();
  for (const connection of graph.connections) {
    const edges = adjacency.get(connection.toNode) ?? [];
    edges.push(connection.fromNode);
    adjacency.set(connection.toNode, edges);
  }
  const visit = (node: string, path: Set<string>): boolean => {
    if (path.has(node)) return true;
    const nextPath = new Set(path); nextPath.add(node);
    return (adjacency.get(node) ?? []).some(next => visit(next, nextPath));
  };
  for (const node of graph.nodes) if (visit(node.id, new Set())) throw new Error('Shader graph contains a connection cycle');
}

export function validateShaderGraph(graph: ShaderGraph): void {
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.connections)) throw new Error('Invalid shader graph');
  if (graph.nodes.length > 512 || graph.connections.length > 2048) throw new Error('Shader graph exceeds supported limits');
  const ids = new Set<string>();
  for (const node of graph.nodes) {
    if (!node || typeof node.id !== 'string' || !node.id || ids.has(node.id)) throw new Error('Shader node identifiers must be non-empty and unique');
    ids.add(node.id);
    if (!definitions[node.type]) throw new Error(`Unsupported shader node type: ${String(node.type)}`);
    if (!Array.isArray(node.position) || node.position.length !== 2 || !node.position.every(finite)) throw new Error('Invalid shader node position');
    if (!node.inputs || typeof node.inputs !== 'object') throw new Error('Shader node inputs are required');
    for (const input of definitions[node.type].inputs) {
      const value = node.inputs[input.name];
      if (value === undefined) continue;
      if (input.type === 'color') asColor(value);
      else if (input.type === 'vector') asVector(value);
      else if (input.type === 'float') asFloat(value);
    }
    if (node.image !== undefined && (typeof node.image !== 'string' || !node.image || node.image.length > 1024)) throw new Error('Invalid texture reference');
    if (node.ramp !== undefined) {
      if (!Array.isArray(node.ramp) || node.ramp.length < 2 || node.ramp.length > 32) throw new Error('Color ramp needs between 2 and 32 stops');
      for (const stop of node.ramp) { if (!finite(stop.position) || stop.position < 0 || stop.position > 1) throw new Error('Invalid color ramp stop'); asColor(stop.color); }
    }
  }
  const connectionIds = new Set<string>();
  for (const connection of graph.connections) {
    if (!connection || typeof connection.id !== 'string' || !connection.id || connectionIds.has(connection.id)) throw new Error('Shader connection identifiers must be non-empty and unique');
    connectionIds.add(connection.id);
    const from = nodeById(graph, connection.fromNode), to = nodeById(graph, connection.toNode);
    const output = socketDefinition(from, connection.fromSocket, true), input = socketDefinition(to, connection.toSocket, false);
    if (output.type !== input.type) throw new Error(`Cannot connect ${output.type} output to ${input.type} input`);
  }
  assertAcyclic(graph);
}

export function addShaderNode(graph: ShaderGraph, type: ShaderNodeType, position: [number, number] = [80, 80]): ShaderGraph {
  validateShaderGraph(graph);
  return { ...graph, nodes: [...graph.nodes, createShaderNode(type, position)] };
}

export function removeShaderNode(graph: ShaderGraph, id: string): ShaderGraph {
  nodeById(graph, id);
  return { nodes: graph.nodes.filter(node => node.id !== id), connections: graph.connections.filter(connection => connection.fromNode !== id && connection.toNode !== id) };
}

export function moveShaderNode(graph: ShaderGraph, id: string, position: [number, number]): ShaderGraph {
  nodeById(graph, id);
  if (!Array.isArray(position) || position.length !== 2 || !position.every(finite)) throw new Error('Node position must be finite');
  return { ...graph, nodes: graph.nodes.map(node => node.id === id ? { ...node, position: [position[0], position[1]] } : node) };
}

export function duplicateShaderNode(graph: ShaderGraph, id: string): ShaderGraph {
  const source = nodeById(graph, id);
  const duplicate: ShaderNode = {
    ...source, id: makeId(source.type), position: [source.position[0] + 40, source.position[1] + 40],
    inputs: Object.fromEntries(Object.entries(source.inputs).map(([key, value]) => [key, cloneValue(value)])),
    ...(source.image ? { image: source.image } : {}),
    ...(source.ramp ? { ramp: source.ramp.map(stop => ({ ...stop, color: [...stop.color] as Color })) } : {}),
  };
  return { ...graph, nodes: [...graph.nodes, duplicate] };
}

export function connectShaderNodes(graph: ShaderGraph, connection: Omit<ShaderConnection, 'id'> & { id?: string }): ShaderGraph {
  validateShaderGraph(graph);
  const from = nodeById(graph, connection.fromNode), to = nodeById(graph, connection.toNode);
  const output = socketDefinition(from, connection.fromSocket, true), input = socketDefinition(to, connection.toSocket, false);
  if (output.type !== input.type) throw new Error(`Cannot connect ${output.type} output to ${input.type} input`);
  if (graph.connections.some(item => item.fromNode === connection.fromNode && item.fromSocket === connection.fromSocket && item.toNode === connection.toNode && item.toSocket === connection.toSocket)) {
    throw new Error('Shader connection already exists');
  }
  const candidate: ShaderGraph = {
    ...graph,
    connections: [...graph.connections.filter(item => !(item.toNode === connection.toNode && item.toSocket === connection.toSocket)), { ...connection, id: connection.id ?? makeId('connection') }],
  };
  assertAcyclic(candidate);
  validateShaderGraph(candidate);
  return candidate;
}

export function disconnectShaderNodes(graph: ShaderGraph, id: string): ShaderGraph {
  if (!graph.connections.some(connection => connection.id === id)) throw new Error('Shader connection does not exist');
  return { ...graph, connections: graph.connections.filter(connection => connection.id !== id) };
}

function noise2(x: number, y: number): number {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return value - Math.floor(value);
}

function mixColor(a: Color, b: Color, factor: number): Color {
  return [a[0] + (b[0] - a[0]) * factor, a[1] + (b[1] - a[1]) * factor, a[2] + (b[2] - a[2]) * factor, a[3] + (b[3] - a[3]) * factor] as Color;
}
function scaleColor(value: Color, scalar: number): Color { return [value[0] * scalar, value[1] * scalar, value[2] * scalar, value[3]] as Color; }
function mixSample(a: ShaderSample, b: ShaderSample, factor: number): ShaderSample {
  return {
    color: mixColor(a.color, b.color, factor), alpha: a.alpha + (b.alpha - a.alpha) * factor,
    metallic: a.metallic + (b.metallic - a.metallic) * factor, roughness: a.roughness + (b.roughness - a.roughness) * factor,
    emission: mixColor(a.emission, b.emission, factor), normal: factor < 0.5 ? a.normal : b.normal,
  };
}

export function evaluateShaderGraph(graph: ShaderGraph, context: ShaderEvaluationContext = {}): ShaderEvaluation {
  validateShaderGraph(graph);
  const outputs = graph.nodes.filter(node => node.type === 'materialOutput');
  if (!outputs.length) throw new Error('Shader graph has no Material Output node');
  const missingAssets = new Set<string>();
  const memo = new Map<string, Record<string, unknown>>();
  const evaluating = new Set<string>();

  const evaluateNode = (node: ShaderNode): Record<string, unknown> => {
    const cached = memo.get(node.id);
    if (cached) return cached;
    if (evaluating.has(node.id)) throw new Error('Shader graph contains a connection cycle');
    evaluating.add(node.id);
    const input = (name: string): unknown => {
      const connection = graph.connections.find(item => item.toNode === node.id && item.toSocket === name);
      if (connection) {
        const source = evaluateNode(nodeById(graph, connection.fromNode));
        return source[connection.fromSocket];
      }
      return node.inputs[name];
    };
    const result: Record<string, unknown> = {};
    switch (node.type) {
      case 'principled': {
        const base = asColor(input('Base Color'));
        const emission = scaleColor(asColor(input('Emission Color')), asFloat(input('Emission Strength')));
        result.BSDF = {
          color: base, alpha: clamp(asFloat(input('Alpha'))), metallic: clamp(asFloat(input('Metallic'))),
          roughness: clamp(asFloat(input('Roughness'))), emission, normal: asVector(input('Normal')),
        } satisfies ShaderSample;
        break;
      }
      case 'diffuse': result.BSDF = { color: asColor(input('Color')), alpha: 1, metallic: 0, roughness: 1, emission: color(0, 0, 0) } satisfies ShaderSample; break;
      case 'emission': {
        const emitted = scaleColor(asColor(input('Color')), asFloat(input('Strength')));
        result.Emission = { color: emitted, alpha: 1, metallic: 0, roughness: 1, emission: emitted } satisfies ShaderSample;
        break;
      }
      case 'transparent': result.BSDF = { color: asColor(input('Color')), alpha: 0, metallic: 0, roughness: 1, emission: color(0, 0, 0) } satisfies ShaderSample; break;
      case 'mixShader': {
        const first = input('Shader1'), second = input('Shader2');
        if (!isShaderSample(first) || !isShaderSample(second)) throw new Error('Mix Shader requires two connected shader inputs');
        result.Shader = mixSample(first, second, clamp(asFloat(input('Fac'))));
        break;
      }
      case 'imageTexture': {
        const uv = asVector(input('Vector'));
        const textureUv: [number, number] = [uv[0], uv[1]];
        if (!node.image) throw new Error('Image Texture node has no texture asset');
        let sampled: Color;
        if (context.sampleTexture) sampled = context.sampleTexture(node.image, textureUv);
        else { missingAssets.add(node.image); sampled = color(1, 1, 1); }
        result.Color = sampled; result.Alpha = sampled[3];
        break;
      }
      case 'noiseTexture': {
        const coordinates = asVector(input('Vector')), scale = Math.max(0.0001, asFloat(input('Scale')));
        const detail = Math.max(0, asFloat(input('Detail'))), roughness = clamp(asFloat(input('Roughness')));
        let value = 0, amplitude = 1, total = 0, frequency = scale;
        for (let octave = 0; octave <= detail; octave++) {
          value += noise2(coordinates[0] * frequency + octave * 17.17, coordinates[1] * frequency - octave * 9.13) * amplitude;
          total += amplitude; amplitude *= roughness; frequency *= 2;
        }
        value = total ? value / total : 0;
        result.Color = color(value, value, value); result.Fac = value;
        break;
      }
      case 'colorRamp': {
        const stops = node.ramp ?? [{ position: 0, color: color(0, 0, 0) }, { position: 1, color: color(1, 1, 1) }];
        const sorted = [...stops].sort((a, b) => a.position - b.position), factor = clamp(asFloat(input('Fac')));
        let sampled = sorted[0].color;
        for (let index = 0; index < sorted.length - 1; index++) {
          const left = sorted[index], right = sorted[index + 1];
          if (factor >= left.position && factor <= right.position) {
            const local = right.position === left.position ? 0 : (factor - left.position) / (right.position - left.position);
            sampled = mixColor(left.color, right.color, local); break;
          }
          if (factor > right.position) sampled = right.color;
        }
        result.Color = sampled; result.Alpha = sampled[3];
        break;
      }
      case 'normalMap': {
        const sampled = asColor(input('Color')), strength = asFloat(input('Strength'));
        result.Normal = vector((sampled[0] * 2 - 1) * strength, (sampled[1] * 2 - 1) * strength, sampled[2] * 2 - 1);
        break;
      }
      case 'uvCoordinates': { const uv = context.uv ?? [0, 0]; result.UV = vector(uv[0], uv[1], 0); break; }
      case 'mapping': {
        const source = asVector(input('Vector')), location = asVector(input('Location')), rotation = asVector(input('Rotation')), scaleValue = asVector(input('Scale'));
        let [x, y, z] = [source[0] * scaleValue[0] + location[0], source[1] * scaleValue[1] + location[1], source[2] * scaleValue[2] + location[2]];
        const [rx, ry, rz] = rotation;
        const y1 = y * Math.cos(rx) - z * Math.sin(rx), z1 = y * Math.sin(rx) + z * Math.cos(rx); y = y1; z = z1;
        const x2 = x * Math.cos(ry) + z * Math.sin(ry), z2 = -x * Math.sin(ry) + z * Math.cos(ry); x = x2; z = z2;
        const x3 = x * Math.cos(rz) - y * Math.sin(rz), y3 = x * Math.sin(rz) + y * Math.cos(rz); x = x3; y = y3;
        result.Vector = vector(x, y, z);
        break;
      }
      case 'materialOutput': break;
    }
    evaluating.delete(node.id);
    memo.set(node.id, result);
    return result;
  };

  for (const output of outputs) {
    const connection = graph.connections.find(item => item.toNode === output.id && item.toSocket === 'Surface');
    if (!connection) continue;
    const source = evaluateNode(nodeById(graph, connection.fromNode));
    const sample = source[connection.fromSocket];
    if (!isShaderSample(sample)) throw new Error('Material Output Surface must be connected to a shader');
    return { ...sample, missingAssets: [...missingAssets] };
  }
  throw new Error('Material Output has no Surface connection');
}

export function serializeShaderGraph(graph: ShaderGraph): string {
  validateShaderGraph(graph);
  return JSON.stringify(graph);
}

export function parseShaderGraph(text: string): ShaderGraph {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('Invalid shader graph JSON'); }
  const graph = value as ShaderGraph;
  validateShaderGraph(graph);
  return graph;
}
