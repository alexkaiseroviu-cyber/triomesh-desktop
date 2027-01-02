import { type EditableMesh, type Vec3, faceNormal, rebuildTopology, validateMesh } from './mesh-core.ts';

export type UvTuple = [number, number];
export type UvCoordinate = { uv: UvTuple; sourceVertexId: number };
export type UvLayer = { name: string; coordinates: UvCoordinate[]; faces: number[][] };
export type UvProjection = 'smart' | 'cube' | 'planar' | 'cylindrical' | 'spherical' | 'unwrap';
export type UvTransform = { translate?: UvTuple; rotate?: number; scale?: number | UvTuple };

function finite(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }
function cloneLayer(layer: UvLayer): UvLayer { return { name: layer.name, coordinates: layer.coordinates.map(coordinate => ({ uv: [...coordinate.uv] as UvTuple, sourceVertexId: coordinate.sourceVertexId })), faces: layer.faces.map(face => [...face]) }; }
function add(a: Vec3, b: Vec3): Vec3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function sub(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function mul(a: Vec3, scalar: number): Vec3 { return [a[0] * scalar, a[1] * scalar, a[2] * scalar]; }
function dot(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function length(a: Vec3): number { return Math.sqrt(dot(a, a)); }
function average(points: Vec3[]): Vec3 { return mul(points.reduce((sum, point) => add(sum, point), [0, 0, 0] as Vec3), 1 / Math.max(1, points.length)); }
function dominantAxis(normal: Vec3): 0 | 1 | 2 { return Math.abs(normal[0]) > Math.abs(normal[1]) ? (Math.abs(normal[0]) > Math.abs(normal[2]) ? 0 : 2) : (Math.abs(normal[1]) > Math.abs(normal[2]) ? 1 : 2); }
function axesForNormal(normal: Vec3): [number, number] { const axis = dominantAxis(normal); return axis === 0 ? [1, 2] : axis === 1 ? [0, 2] : [0, 1]; }

export function validateUvLayer(layer: UvLayer): void {
  if (!layer || !Array.isArray(layer.coordinates) || !Array.isArray(layer.faces)) throw new Error('Invalid UV layer');
  if (layer.coordinates.length > 1_000_000 || layer.faces.length > 100_000) throw new Error('UV layer exceeds supported limits');
  if (typeof layer.name !== 'string' || layer.name.length > 128) throw new Error('Invalid UV layer name');
  for (const coordinate of layer.coordinates) {
    if (!coordinate || !Array.isArray(coordinate.uv) || coordinate.uv.length !== 2 || !coordinate.uv.every(finite)) throw new Error('UV coordinates must contain two finite values');
    if (!Number.isSafeInteger(coordinate.sourceVertexId) || coordinate.sourceVertexId <= 0) throw new Error('UV coordinate source vertex ID must be a positive integer');
  }
  for (const face of layer.faces) {
    if (!Array.isArray(face) || face.length < 3) throw new Error('UV faces need at least three corners');
    if (new Set(face).size !== face.length) throw new Error('UV face contains duplicate coordinates');
    for (const index of face) if (!Number.isInteger(index) || index < 0 || index >= layer.coordinates.length) throw new Error('UV face references an invalid coordinate');
  }
}

function normalizeLayer(layer: UvLayer): UvLayer {
  if (!layer.coordinates.length) return layer;
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const coordinate of layer.coordinates) {
    minU = Math.min(minU, coordinate.uv[0]); maxU = Math.max(maxU, coordinate.uv[0]);
    minV = Math.min(minV, coordinate.uv[1]); maxV = Math.max(maxV, coordinate.uv[1]);
  }
  const rangeU = maxU - minU, rangeV = maxV - minV;
  return { ...layer, coordinates: layer.coordinates.map(coordinate => ({
    sourceVertexId: coordinate.sourceVertexId,
    uv: [rangeU < 1e-10 ? 0.5 : (coordinate.uv[0] - minU) / rangeU, rangeV < 1e-10 ? 0.5 : (coordinate.uv[1] - minV) / rangeV] as UvTuple,
  })) };
}

export function projectUv(mesh: EditableMesh, projection: UvProjection = 'smart'): UvLayer {
  validateMesh(mesh);
  if (!['smart', 'cube', 'planar', 'cylindrical', 'spherical', 'unwrap'].includes(projection)) throw new Error(`Unsupported UV projection: ${String(projection)}`);
  const source = rebuildTopology(mesh);
  const center = average(source.vertices);
  let radius = 1e-6;
  for (const vertex of source.vertices) radius = Math.max(radius, length(sub(vertex, center)));
  const coordinates: UvCoordinate[] = [], faces: number[][] = [], cache = new Map<string, number>();
  const addCoordinate = (sourceVertexId: number, uv: UvTuple, key: string): number => {
    const existing = cache.get(key); if (existing !== undefined) return existing;
    const index = coordinates.length; coordinates.push({ uv: [uv[0], uv[1]], sourceVertexId }); cache.set(key, index); return index;
  };
  source.faces.forEach((face, faceIndex) => {
    const normal = faceNormal(source, faceIndex), [uAxis, vAxis] = axesForNormal(normal);
    const uvFace = face.map(vertexIndex => {
      const position = source.vertices[vertexIndex], relative = sub(position, center), sourceVertexId = source.vertexIds![vertexIndex];
      let uv: UvTuple;
      if (projection === 'cylindrical') uv = [Math.atan2(relative[2], relative[0]) / (Math.PI * 2) + 0.5, relative[1] / radius * 0.5 + 0.5];
      else if (projection === 'spherical') uv = [Math.atan2(relative[2], relative[0]) / (Math.PI * 2) + 0.5, Math.acos(Math.max(-1, Math.min(1, relative[1] / radius))) / Math.PI];
      else uv = [position[uAxis], position[vAxis]];
      const seam = projection === 'cube' || projection === 'smart';
      return addCoordinate(sourceVertexId, uv, seam ? `${faceIndex}:${sourceVertexId}` : `${sourceVertexId}`);
    });
    faces.push(uvFace);
  });
  const layer = normalizeLayer({ name: `${projection} UV`, coordinates, faces });
  validateUvLayer(layer);
  return layer;
}

export function transformUvSelection(layer: UvLayer, selected: Iterable<number>, transform: UvTransform): UvLayer {
  validateUvLayer(layer);
  const ids = new Set(selected);
  for (const id of ids) if (!Number.isInteger(id) || id < 0 || id >= layer.coordinates.length) throw new Error('UV coordinate selection is out of range');
  if (transform.translate && (!Array.isArray(transform.translate) || transform.translate.length !== 2 || !transform.translate.every(finite))) throw new Error('UV translation must be finite');
  if (transform.rotate !== undefined && !finite(transform.rotate)) throw new Error('UV rotation must be finite');
  if (transform.scale !== undefined && !(finite(transform.scale) || (Array.isArray(transform.scale) && transform.scale.length === 2 && transform.scale.every(finite)))) throw new Error('UV scale must be finite');
  const result = cloneLayer(layer);
  if (!ids.size) return result;
  const selectedCoordinates = [...ids].map(id => result.coordinates[id].uv);
  const center: UvTuple = [selectedCoordinates.reduce((sum, uv) => sum + uv[0], 0) / ids.size, selectedCoordinates.reduce((sum, uv) => sum + uv[1], 0) / ids.size];
  const translate = transform.translate ?? [0, 0], angle = transform.rotate ?? 0;
  const scaleValue = transform.scale ?? 1, scaleX = finite(scaleValue) ? scaleValue : scaleValue[0], scaleY = finite(scaleValue) ? scaleValue : scaleValue[1];
  for (const id of ids) {
    const uv = result.coordinates[id].uv;
    let x = uv[0] + translate[0] - center[0], y = uv[1] + translate[1] - center[1];
    const rotatedX = x * Math.cos(angle) - y * Math.sin(angle), rotatedY = x * Math.sin(angle) + y * Math.cos(angle);
    x = rotatedX * scaleX; y = rotatedY * scaleY;
    result.coordinates[id].uv = [x + center[0], y + center[1]];
  }
  validateUvLayer(result);
  return result;
}

function faceAdjacency(layer: UvLayer): Map<number, Set<number>> {
  const coordinateFaces = new Map<number, number[]>();
  layer.faces.forEach((face, faceIndex) => face.forEach(coordinate => {
    const faces = coordinateFaces.get(coordinate) ?? []; faces.push(faceIndex); coordinateFaces.set(coordinate, faces);
  }));
  const adjacency = new Map<number, Set<number>>();
  for (const faces of coordinateFaces.values()) for (const face of faces) {
    const set = adjacency.get(face) ?? new Set<number>(); set.add(face); adjacency.set(face, set);
    for (const other of faces) if (other !== face) set.add(other);
  }
  return adjacency;
}

export function findUvIslands(layer: UvLayer): number[][] {
  validateUvLayer(layer);
  const adjacency = faceAdjacency(layer), unseen = new Set(layer.faces.map((_face, index) => index)), islands: number[][] = [];
  while (unseen.size) {
    const start = unseen.values().next().value as number, island: number[] = [], queue = [start]; unseen.delete(start);
    while (queue.length) {
      const face = queue.pop()!; island.push(face);
      for (const next of adjacency.get(face) ?? []) if (unseen.delete(next)) queue.push(next);
    }
    islands.push(island);
  }
  return islands;
}

export function selectUvIsland(layer: UvLayer, coordinateId: number): number[] {
  validateUvLayer(layer);
  const faceIndex = layer.faces.findIndex(face => face.includes(coordinateId));
  if (faceIndex < 0) throw new Error('UV coordinate does not belong to a face');
  const island = findUvIslands(layer).find(faces => faces.includes(faceIndex)) ?? [faceIndex];
  const coordinates = new Set<number>(); island.forEach(index => layer.faces[index].forEach(coordinate => coordinates.add(coordinate)));
  return [...coordinates];
}

export function detectUvBoundaries(layer: UvLayer): [number, number][] {
  validateUvLayer(layer);
  const edges = new Map<string, { edge: [number, number]; count: number }>();
  for (const face of layer.faces) for (let index = 0; index < face.length; index++) {
    const a = face[index], b = face[(index + 1) % face.length], key = a < b ? `${a}:${b}` : `${b}:${a}`;
    const current = edges.get(key) ?? { edge: [Math.min(a, b), Math.max(a, b)] as [number, number], count: 0 }; current.count++; edges.set(key, current);
  }
  return [...edges.values()].filter(entry => entry.count === 1).map(entry => entry.edge);
}

type Triangle = [UvTuple, UvTuple, UvTuple];
function trianglesOverlap(a: Triangle, b: Triangle): boolean {
  const axes: UvTuple[] = [];
  for (const triangle of [a, b]) for (let index = 0; index < 3; index++) {
    const p = triangle[index], q = triangle[(index + 1) % 3], edge: UvTuple = [q[0] - p[0], q[1] - p[1]];
    axes.push([-edge[1], edge[0]]);
  }
  for (const axis of axes) {
    const project = (triangle: Triangle) => triangle.map(point => point[0] * axis[0] + point[1] * axis[1]);
    const pa = project(a), pb = project(b);
    if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false;
  }
  return true;
}

export function detectUvOverlaps(layer: UvLayer): [number, number][] {
  validateUvLayer(layer);
  const triangles = layer.faces.map(face => face.slice(1, -1).map((_corner, index): Triangle => [layer.coordinates[face[0]].uv, layer.coordinates[face[index + 1]].uv, layer.coordinates[face[index + 2]].uv]));
  const overlaps: [number, number][] = [];
  for (let first = 0; first < layer.faces.length; first++) for (let second = first + 1; second < layer.faces.length; second++) {
    const shared = layer.faces[first].filter(coordinate => layer.faces[second].includes(coordinate)).length;
    if (shared >= 2) continue;
    if (triangles[first].some(a => triangles[second].some(b => trianglesOverlap(a, b)))) overlaps.push([first, second]);
  }
  return overlaps;
}

export function serializeUvLayer(layer: UvLayer): string { validateUvLayer(layer); return JSON.stringify(layer); }
export function parseUvLayer(text: string): UvLayer {
  let value: unknown; try { value = JSON.parse(text); } catch { throw new Error('Invalid UV layer JSON'); }
  const layer = value as UvLayer; validateUvLayer(layer); return layer;
}
