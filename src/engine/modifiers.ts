import {
  type EditableMesh,
  type MeshFace,
  type Vec3,
  allocateId,
  analyzeMesh,
  bevelFace,
  edgeKey,
  faceNormal,
  finalize,
  rebuildTopology,
  validateMesh,
} from './mesh-core.ts';

export type ModifierType = 'subdivision' | 'bevel' | 'solidify' | 'mirror' | 'array';
export type ModifierParams = {
  levels?: number;
  width?: number;
  thickness?: number;
  axis?: 'x' | 'y' | 'z';
  merge?: boolean;
  count?: number;
  offset?: Vector3Tuple;
};
export type Vector3Tuple = [number, number, number];
export type ModifierEntry = {
  id: string;
  type: ModifierType;
  name: string;
  enabled: boolean;
  params: ModifierParams;
};
export type ModifierEvaluation = { mesh: EditableMesh; faceSources: number[] };

const TYPES: readonly ModifierType[] = ['subdivision', 'bevel', 'solidify', 'mirror', 'array'];
const LABELS: Record<ModifierType, string> = {
  subdivision: 'Subdivision Surface', bevel: 'Bevel', solidify: 'Solidify', mirror: 'Mirror', array: 'Array',
};

function makeId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  return `modifier-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function vector(value: unknown): value is Vector3Tuple {
  return Array.isArray(value) && value.length === 3 && value.every(finite);
}

export function createModifier(type: ModifierType): ModifierEntry {
  if (!TYPES.includes(type)) throw new Error(`Unsupported modifier type: ${String(type)}`);
  const params: ModifierParams = type === 'subdivision' ? { levels: 1 }
    : type === 'bevel' ? { width: 0.05 }
      : type === 'solidify' ? { thickness: 0.1 }
        : type === 'mirror' ? { axis: 'x', merge: true }
          : { count: 2, offset: [1, 0, 0] };
  return { id: makeId(), type, name: LABELS[type], enabled: true, params };
}

export function validateModifier(entry: ModifierEntry): void {
  if (!entry || !TYPES.includes(entry.type)) throw new Error('Unsupported modifier type');
  if (typeof entry.id !== 'string' || entry.id.length === 0 || entry.id.length > 128) throw new Error('Invalid modifier identifier');
  if (typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length > 128) throw new Error('Invalid modifier name');
  if (typeof entry.enabled !== 'boolean') throw new Error('Modifier enabled must be boolean');
  const p = entry.params;
  if (!p || typeof p !== 'object') throw new Error('Modifier parameters are required');
  if (entry.type === 'subdivision' && (!Number.isInteger(p.levels) || p.levels! < 1 || p.levels! > 4)) {
    throw new Error('Subdivision levels must be an integer from 1 to 4');
  }
  if (entry.type === 'bevel' && (!finite(p.width) || p.width! <= 0 || p.width! > 10)) {
    throw new Error('Bevel width must be greater than zero and at most 10');
  }
  if (entry.type === 'solidify' && (!finite(p.thickness) || p.thickness! === 0 || Math.abs(p.thickness!) > 10)) {
    throw new Error('Solidify thickness must be non-zero and at most 10');
  }
  if (entry.type === 'mirror' && (!['x', 'y', 'z'].includes(p.axis ?? '') || typeof p.merge !== 'boolean')) {
    throw new Error('Mirror axis must be x, y or z and merge must be boolean');
  }
  if (entry.type === 'array' && (!Number.isInteger(p.count) || p.count! < 1 || p.count! > 1000 || !vector(p.offset))) {
    throw new Error('Array count must be an integer from 1 to 1000 and offset must be a finite vector');
  }
}

export function validateModifierStack(stack: readonly ModifierEntry[]): void {
  if (!Array.isArray(stack) || stack.length > 128) throw new Error('Modifier stack must contain at most 128 entries');
  const ids = new Set<string>();
  for (const entry of stack) {
    validateModifier(entry);
    if (ids.has(entry.id)) throw new Error('Duplicate modifier identifier');
    ids.add(entry.id);
  }
}

export function updateModifier(entry: ModifierEntry, patch: Partial<Omit<ModifierEntry, 'id' | 'type'>>): ModifierEntry {
  const next = { ...entry, ...patch, params: { ...entry.params, ...(patch.params ?? {}) } };
  validateModifier(next);
  return next;
}

function add(a: Vec3, b: Vec3): Vec3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function sub(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function mul(a: Vec3, scalar: number): Vec3 { return [a[0] * scalar, a[1] * scalar, a[2] * scalar]; }
function dot(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function length(a: Vec3): number { return Math.sqrt(dot(a, a)); }
function normalize(a: Vec3): Vec3 {
  const magnitude = length(a);
  if (magnitude < 1e-10) throw new Error('Cannot normalize a zero-length vector');
  return mul(a, 1 / magnitude);
}
function average(points: Vec3[]): Vec3 {
  if (!points.length) throw new Error('Cannot average an empty point set');
  return mul(points.reduce((sum, point) => add(sum, point), [0, 0, 0] as Vec3), 1 / points.length);
}

function nextIds(source: EditableMesh): () => number {
  const allocator = rebuildTopology(source);
  return () => allocateId(allocator);
}

function finish(vertices: Vec3[], faces: MeshFace[], vertexIds: number[], faceIds: number[], source: EditableMesh): EditableMesh {
  const result = finalize(vertices, faces, source, vertexIds, faceIds, []);
  validateMesh(result);
  return result;
}

function subdivision(mesh: EditableMesh, levels: number, sources: number[]): ModifierEvaluation {
  let result = rebuildTopology(mesh);
  let faceSources = [...sources];
  for (let level = 0; level < levels; level++) {
    const topology = analyzeMesh(result);
    const ids = nextIds(result);
    const facePoints = result.faces.map(face => average(face.map(index => result.vertices[index])));
    const edgePointByKey = new Map<string, Vec3>();
    const edgeMidpointByKey = new Map<string, Vec3>();
    for (const edge of result.edges!) {
      const a = result.vertexIds!.indexOf(edge.vertexIds[0]);
      const b = result.vertexIds!.indexOf(edge.vertexIds[1]);
      const key = edgeKey(...edge.vertexIds);
      const adjacent = edge.faceIds.map(id => facePoints[result.faceIds!.indexOf(id)]).filter((point): point is Vec3 => Boolean(point));
      edgePointByKey.set(key, average([...adjacent, result.vertices[a], result.vertices[b]]));
      edgeMidpointByKey.set(key, average([result.vertices[a], result.vertices[b]]));
    }
    const vertexPointByIndex = result.vertices.map((position, vertexIndex) => {
      const vertexId = result.vertexIds![vertexIndex];
      const incidentEdges = topology.vertexToEdges.get(vertexId) ?? [];
      const boundary = incidentEdges.some(id => (topology.edgeToFaces.get(id)?.length ?? 0) < 2);
      if (boundary) return position;
      const incidentFaces = topology.vertexToFaces.get(vertexId) ?? [];
      if (!incidentFaces.length) return position;
      const faceAverage = average(incidentFaces.map(id => facePoints[result.faceIds!.indexOf(id)]));
      const edgeAverage = average(incidentEdges.map(id => {
        const edge = result.edges!.find(item => item.id === id)!;
        return edgeMidpointByKey.get(edgeKey(...edge.vertexIds))!;
      }));
      const n = incidentFaces.length;
      return mul(add(add(faceAverage, mul(edgeAverage, 2)), mul(position, n - 3)), 1 / n);
    });
    const vertices: Vec3[] = [...vertexPointByIndex];
    const vertexIds = [...result.vertexIds!];
    const edgeIndexByKey = new Map<string, number>();
    for (const edge of result.edges!) {
      edgeIndexByKey.set(edgeKey(...edge.vertexIds), vertices.length);
      vertices.push(edgePointByKey.get(edgeKey(...edge.vertexIds))!);
      vertexIds.push(ids());
    }
    const faceIndexByIndex = new Map<number, number>();
    result.faces.forEach((_face, index) => {
      faceIndexByIndex.set(index, vertices.length);
      vertices.push(facePoints[index]);
      vertexIds.push(ids());
    });
    const faces: MeshFace[] = [], faceIds: number[] = [], nextSources: number[] = [];
    result.faces.forEach((face, faceIndex) => {
      for (let corner = 0; corner < face.length; corner++) {
        const current = face[corner], next = face[(corner + 1) % face.length], previous = face[(corner + face.length - 1) % face.length];
        const currentId = result.vertexIds![current], nextId = result.vertexIds![next], previousId = result.vertexIds![previous];
        const currentEdge = edgeIndexByKey.get(edgeKey(currentId, nextId))!;
        const previousEdge = edgeIndexByKey.get(edgeKey(previousId, currentId))!;
        faces.push([current, currentEdge, faceIndexByIndex.get(faceIndex)!, previousEdge]);
        faceIds.push(ids());
        nextSources.push(faceSources[faceIndex]);
      }
    });
    result = finish(vertices, faces, vertexIds, faceIds, result);
    faceSources = nextSources;
  }
  return { mesh: result, faceSources };
}

function bevel(mesh: EditableMesh, width: number, sources: number[]): ModifierEvaluation {
  let result = rebuildTopology(mesh);
  let faceSources = [...sources];
  const originalFaceIds = [...result.faceIds!];
  for (const faceId of originalFaceIds) {
    const faceIndex = result.faceIds!.indexOf(faceId);
    if (faceIndex < 0) continue;
    const face = result.faces[faceIndex];
    const center = average(face.map(index => result.vertices[index]));
    const radius = average(face.map(index => {
      const delta = sub(result.vertices[index], center);
      return [length(delta), 0, 0] as Vec3;
    }))[0];
    const beforeSources = new Map(result.faceIds!.map((id, index) => [id, faceSources[index]]));
    const next = bevelFace(result, faceIndex, Math.min(0.45, width / Math.max(radius, 1e-6)), width);
    result = next;
    faceSources = next.faceIds!.map(id => beforeSources.get(id) ?? faceId);
  }
  return { mesh: result, faceSources };
}

function solidify(mesh: EditableMesh, thickness: number, sources: number[]): ModifierEvaluation {
  const source = rebuildTopology(mesh), topology = analyzeMesh(source), ids = nextIds(source);
  const normals = source.vertices.map((_vertex, vertexIndex) => {
    const vertexId = source.vertexIds![vertexIndex];
    const faceNormals = (topology.vertexToFaces.get(vertexId) ?? []).map(id => faceNormal(source, source.faceIds!.indexOf(id)));
    return faceNormals.length ? normalize(average(faceNormals)) : [0, 1, 0] as Vec3;
  });
  const vertices: Vec3[] = source.vertices.map(vertex => [...vertex] as Vec3);
  const vertexIds = [...source.vertexIds!];
  const innerIndices = source.vertices.map((vertex, index) => {
    vertices.push(add(vertex, mul(normals[index], -thickness)));
    vertexIds.push(ids());
    return vertices.length - 1;
  });
  const faces: MeshFace[] = [...source.faces.map(face => [...face])];
  const faceIds = [...source.faceIds!];
  const faceSourcesOut = [...sources];
  source.faces.forEach((face, index) => {
    faces.push(face.map(vertex => innerIndices[vertex]).reverse());
    faceIds.push(ids());
    faceSourcesOut.push(sources[index]);
  });
  for (const edge of topology.boundaryEdgeIds) {
    const edgeData = source.edges!.find(item => item.id === edge)!;
    const a = source.vertexIds!.indexOf(edgeData.vertexIds[0]), b = source.vertexIds!.indexOf(edgeData.vertexIds[1]);
    faces.push([a, b, innerIndices[b], innerIndices[a]]);
    faceIds.push(ids());
    faceSourcesOut.push(sources[source.faceIds!.indexOf(edgeData.faceIds[0])] ?? sources[0]);
  }
  return { mesh: finish(vertices, faces, vertexIds, faceIds, source), faceSources: faceSourcesOut };
}

function mirror(mesh: EditableMesh, axis: 'x' | 'y' | 'z', merge: boolean, sources: number[]): ModifierEvaluation {
  const source = rebuildTopology(mesh), ids = nextIds(source), axisIndex = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const vertices: Vec3[] = source.vertices.map(vertex => [...vertex] as Vec3);
  const vertexIds = [...source.vertexIds!];
  const mirroredIndices = source.vertices.map((vertex, index) => {
    if (merge && Math.abs(vertex[axisIndex]) < 1e-8) return index;
    const transformed: [number, number, number] = [vertex[0], vertex[1], vertex[2]];
    transformed[axisIndex] = -transformed[axisIndex];
    vertices.push(transformed);
    vertexIds.push(ids());
    return vertices.length - 1;
  });
  const faces: MeshFace[] = source.faces.map(face => [...face]);
  const faceIds = [...source.faceIds!], faceSourcesOut = [...sources];
  source.faces.forEach((face, index) => {
    const mirrored = face.map(vertex => mirroredIndices[vertex]).reverse();
    if (new Set(mirrored).size !== mirrored.length) return;
    faces.push(mirrored);
    faceIds.push(ids());
    faceSourcesOut.push(sources[index]);
  });
  return { mesh: finish(vertices, faces, vertexIds, faceIds, source), faceSources: faceSourcesOut };
}

function array(mesh: EditableMesh, count: number, offset: Vector3Tuple, sources: number[]): ModifierEvaluation {
  const source = rebuildTopology(mesh), ids = nextIds(source);
  const vertices: Vec3[] = [], vertexIds: number[] = [], faces: MeshFace[] = [], faceIds: number[] = [], faceSourcesOut: number[] = [];
  for (let copy = 0; copy < count; copy++) {
    const indexOffset = vertices.length;
    source.vertices.forEach((vertex, index) => {
      vertices.push(copy === 0 ? [...vertex] as Vec3 : add(vertex, mul(offset, copy)));
      vertexIds.push(copy === 0 ? source.vertexIds![index] : ids());
    });
    source.faces.forEach((face, faceIndex) => {
      faces.push(face.map(index => index + indexOffset));
      faceIds.push(copy === 0 ? source.faceIds![faceIndex] : ids());
      faceSourcesOut.push(sources[faceIndex]);
    });
  }
  return { mesh: finish(vertices, faces, vertexIds, faceIds, source), faceSources: faceSourcesOut };
}

export function applyModifier(mesh: EditableMesh, entry: ModifierEntry, sources?: number[]): ModifierEvaluation {
  validateModifier(entry);
  validateMesh(mesh);
  const source = rebuildTopology(mesh);
  const faceSources = sources ?? source.faceIds ?? [];
  if (faceSources.length !== source.faces.length) throw new Error('Face provenance does not match mesh faces');
  if (!entry.enabled) return { mesh: source, faceSources: [...faceSources] };
  switch (entry.type) {
    case 'subdivision': return subdivision(source, entry.params.levels!, faceSources);
    case 'bevel': return bevel(source, entry.params.width!, faceSources);
    case 'solidify': return solidify(source, entry.params.thickness!, faceSources);
    case 'mirror': return mirror(source, entry.params.axis!, entry.params.merge!, faceSources);
    case 'array': return array(source, entry.params.count!, entry.params.offset!, faceSources);
  }
}

export function evaluateModifierStack(mesh: EditableMesh, stack: readonly ModifierEntry[]): ModifierEvaluation {
  validateModifierStack(stack);
  let current = applyModifier(mesh, { ...createModifier('array'), id: 'identity', type: 'array', params: { count: 1, offset: [0, 0, 0] } });
  for (const entry of stack) if (entry.enabled) current = applyModifier(current.mesh, entry, current.faceSources);
  return current;
}
