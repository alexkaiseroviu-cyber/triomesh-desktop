import {
  validateShaderGraph,
  shaderInputDefinitions,
  shaderOutputDefinitions,
  type Color,
  type ShaderGraph,
  type ShaderNode,
  type ShaderSocketDefinition,
  type Vector3,
} from './shader.ts';

export type GeneratedShader = { vertexShader: string; fragmentShader: string; textures: Record<string, string> };

const sanitize = (value: string) => value.replace(/[^a-zA-Z0-9_]/g, '_');
const float = (value: number) => Number.isFinite(value) ? value.toFixed(6) : '0.000000';
const vec3 = (value: Vector3) => `vec3(${value.map(float).join(', ')})`;
const vec4 = (value: Color) => `vec4(${value.map(float).join(', ')})`;

function literal(value: unknown, socket: ShaderSocketDefinition): string {
  if (socket.type === 'color') return vec4(value as Color);
  if (socket.type === 'vector') return vec3(value as Vector3);
  if (socket.type === 'float') return float(value as number);
  throw new Error(`Shader input ${socket.name} is not connected`);
}

export function generateShader(graph: ShaderGraph): GeneratedShader {
  validateShaderGraph(graph);
  const declarations: string[] = [], textures: Record<string, string> = {}, emitted = new Set<string>();
  const nodeById = (id: string) => graph.nodes.find(node => node.id === id)!;
  const functionName = (node: ShaderNode, socket: string) => `triomesh_${sanitize(node.id)}_${sanitize(socket)}`;
  const emit = (node: ShaderNode, socketName: string): string => {
    const key = `${node.id}:${socketName}`;
    if (emitted.has(key)) return functionName(node, socketName);
    emitted.add(key);
    const socket = shaderOutputDefinitions(node).find(item => item.name === socketName);
    if (!socket) throw new Error(`Unknown output socket ${socketName}`);
    const returnType = socket.type === 'shader' ? 'Sample' : socket.type === 'color' ? 'vec4' : socket.type === 'vector' ? 'vec3' : 'float';
    const input = (name: string): string => {
      const connection = graph.connections.find(item => item.toNode === node.id && item.toSocket === name);
      if (connection) return `${emit(nodeById(connection.fromNode), connection.fromSocket)}()`;
      const definition = shaderInputDefinitions(node).find(item => item.name === name);
      if (!definition) throw new Error(`Unknown input socket ${name}`);
      return literal(node.inputs[name] ?? definition.defaultValue, definition);
    };
    let body = '';
    switch (node.type) {
      case 'principled':
        body = `return makeSample(${input('Base Color')}, ${input('Alpha')}, ${input('Metallic')}, ${input('Roughness')}, ${input('Emission Color')} * ${input('Emission Strength')}, ${input('Normal')});`;
        break;
      case 'diffuse': body = `return makeSample(${input('Color')}, 1.0, 0.0, 1.0, vec4(0.0), vec3(0.0, 0.0, 1.0));`; break;
      case 'emission': body = `vec4 emitted = ${input('Color')} * ${input('Strength')}; return makeSample(emitted, 1.0, 0.0, 1.0, emitted, vec3(0.0, 0.0, 1.0));`; break;
      case 'transparent': body = `return makeSample(${input('Color')}, 0.0, 0.0, 1.0, vec4(0.0), vec3(0.0, 0.0, 1.0));`; break;
      case 'mixShader': {
        const a = input('Shader1'), b = input('Shader2'), factor = input('Fac');
        if (!a.startsWith('triomesh_') || !b.startsWith('triomesh_')) throw new Error('Mix Shader requires connected shader inputs');
        body = `Sample a = ${a}; Sample b = ${b}; float f = ${factor}; return makeSample(mix(a.color, b.color, f), mix(a.alpha, b.alpha, f), mix(a.metallic, b.metallic, f), mix(a.roughness, b.roughness, f), mix(a.emission, b.emission, f), f < 0.5 ? a.normal : b.normal);`;
        break;
      }
      case 'imageTexture': {
        if (!node.image) throw new Error('Image Texture node has no asset');
        const uniform = `tex_${sanitize(node.id)}`; textures[uniform] = node.image;
        body = socketName === 'Alpha' ? `return texture2D(${uniform}, ${input('Vector')}.xy).a;` : `return texture2D(${uniform}, ${input('Vector')}.xy);`;
        break;
      }
      case 'noiseTexture': {
        const coordinates = `${input('Vector')}.xy * ${input('Scale')}`;
        body = socketName === 'Fac' ? `return triomesh_noise_fbm(${coordinates}, ${input('Detail')}, ${input('Roughness')});` : `float n = triomesh_noise_fbm(${coordinates}, ${input('Detail')}, ${input('Roughness')}); return vec4(n, n, n, 1.0);`;
        break;
      }
      case 'colorRamp': {
        const stops = node.ramp ?? [{ position: 0, color: [0, 0, 0, 1] as Color }, { position: 1, color: [1, 1, 1, 1] as Color }];
        const sorted = [...stops].sort((a, b) => a.position - b.position);
        let ramp = `vec4 c = ${vec4(sorted[0].color)};`;
        for (let index = 1; index < sorted.length; index++) ramp += ` if (f >= ${float(sorted[index].position)}) c = ${vec4(sorted[index].color)};`;
        body = `float f = ${input('Fac')}; ${ramp} return ${socketName === 'Alpha' ? 'c.a' : 'c'};`;
        break;
      }
      case 'normalMap': body = `return (${input('Color')}.xyz * 2.0 - 1.0) * ${input('Strength')};`; break;
      case 'uvCoordinates': body = 'return vec3(vUv, 0.0);'; break;
      case 'mapping': body = `return triomesh_mapping(${input('Vector')}, ${input('Location')}, ${input('Rotation')}, ${input('Scale')});`; break;
      case 'materialOutput': throw new Error('Material Output does not have output sockets');
    }
    declarations.push(`${returnType} ${functionName(node, socketName)}() { ${body} }`);
    return functionName(node, socketName);
  };

  const output = graph.nodes.find(node => node.type === 'materialOutput' && graph.connections.some(connection => connection.toNode === node.id && connection.toSocket === 'Surface'));
  if (!output) throw new Error('Material Output has no Surface connection');
  const connection = graph.connections.find(item => item.toNode === output.id && item.toSocket === 'Surface')!;
  const sampleFunction = emit(nodeById(connection.fromNode), connection.fromSocket);
  const uniforms = Object.keys(textures).map(name => `uniform sampler2D ${name};`).join('\n');
  const vertexShader = `varying vec2 vUv; varying vec3 vNormal; varying vec3 vPosition; void main() { vUv = uv; vNormal = normalize(normalMatrix * normal); vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); vPosition = mvPosition.xyz; gl_Position = projectionMatrix * mvPosition; }`;
  const fragmentShader = `precision highp float;
struct Sample { vec4 color; float alpha; float metallic; float roughness; vec4 emission; vec3 normal; };
Sample makeSample(vec4 color, float alpha, float metallic, float roughness, vec4 emission, vec3 normal) { Sample s; s.color = color; s.alpha = alpha; s.metallic = metallic; s.roughness = roughness; s.emission = emission; s.normal = normal; return s; }
varying vec2 vUv; varying vec3 vNormal; varying vec3 vPosition;
${uniforms}
float triomesh_hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float triomesh_noise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(triomesh_hash(i), triomesh_hash(i + vec2(1.0, 0.0)), f.x), mix(triomesh_hash(i + vec2(0.0, 1.0)), triomesh_hash(i + vec2(1.0, 1.0)), f.x), f.y); }
float triomesh_noise_fbm(vec2 p, float detail, float roughness) { float value = 0.0; float amplitude = 0.5; float frequency = 1.0; for (int i = 0; i < 6; i++) { if (float(i) > detail) break; value += triomesh_noise(p * frequency) * amplitude; frequency *= 2.0; amplitude *= roughness; } return value; }
vec3 triomesh_mapping(vec3 v, vec3 location, vec3 rotation, vec3 scaleValue) { vec3 p = v * scaleValue + location; float cx = cos(rotation.x); float sx = sin(rotation.x); p.yz = mat2(cx, -sx, sx, cx) * p.yz; float cy = cos(rotation.y); float sy = sin(rotation.y); p.xz = mat2(cy, sy, -sy, cy) * p.xz; float cz = cos(rotation.z); float sz = sin(rotation.z); p.xy = mat2(cz, -sz, sz, cz) * p.xy; return p; }
${declarations.join('\n')}
void main() { Sample s = ${sampleFunction}(); vec3 N = normalize(vNormal + s.normal * 0.15); vec3 L = normalize(vec3(0.4, 0.8, 0.6)); vec3 V = normalize(-vPosition); vec3 H = normalize(L + V); float diffuse = max(dot(N, L), 0.0); float specular = pow(max(dot(N, H), 0.0), mix(8.0, 128.0, 1.0 - s.roughness)); vec3 color = s.color.rgb * (0.25 + 0.75 * diffuse) + vec3(specular) * (1.0 - s.metallic) * 0.35 + s.emission.rgb; gl_FragColor = vec4(color, s.alpha * s.color.a); }`;
  return { vertexShader, fragmentShader, textures };
}
