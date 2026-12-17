export type Vec3 = readonly [number, number, number];
export type MeshFace = readonly number[];

/** Edges refer to stable vertex IDs; faces are derived whenever topology is rebuilt. */
export type MeshEdge = { id: number; vertexIds: [number, number]; faceIds: number[] };
export type EditableMesh = {
  /** Positions stay in an indexed array for compatibility with Three.js geometry. */
  vertices: Vec3[];
  /** Ordered vertex indices; winding defines the face normal. */
  faces: MeshFace[];
  /** Optional for backwards-compatible project files; assigned on first topology rebuild. */
  vertexIds?: number[];
  faceIds?: number[];
  edges?: MeshEdge[];
  nextId?: number;
};

export type MeshTopology = {
  edges: MeshEdge[];
  vertexToEdges: Map<number, number[]>;
  vertexToFaces: Map<number, number[]>;
  edgeToFaces: Map<number, number[]>;
  faceToEdges: Map<number, number[]>;
  connectedComponents: number[][];
  boundaryEdgeIds: number[];
  nonManifoldEdgeIds: number[];
  isolatedVertexIds: number[];
};

export const EPSILON = 1e-8;
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, amount: number): Vec3 => [a[0] * amount, a[1] * amount, a[2] * amount];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec3): number => Math.sqrt(dot(a, a));
const normalize = (a: Vec3): Vec3 => {
  const magnitude = length(a);
  if (magnitude < EPSILON) throw new Error('Cannot normalize a zero-length vector');
  return scale(a, 1 / magnitude);
};
export const edgeKey = (a: number, b: number): string => a < b ? `${a}:${b}` : `${b}:${a}`;
const cloneMesh = (mesh: EditableMesh): EditableMesh => ({
  vertices: mesh.vertices.map(vertex => [...vertex] as Vec3),
  faces: mesh.faces.map(face => [...face]),
  ...(mesh.vertexIds ? { vertexIds: [...mesh.vertexIds] } : {}),
  ...(mesh.faceIds ? { faceIds: [...mesh.faceIds] } : {}),
  ...(mesh.edges ? { edges: mesh.edges.map(edge => ({ id: edge.id, vertexIds: [...edge.vertexIds] as [number, number], faceIds: [...edge.faceIds] })) } : {}),
  ...(mesh.nextId !== undefined ? { nextId: mesh.nextId } : {}),
});

export function allocateId(mesh: EditableMesh): number {
  const nextId = Number.isSafeInteger(mesh.nextId) && mesh.nextId! > 0 ? mesh.nextId! : 1;
  let maxId = nextId - 1;
  for (const id of mesh.vertexIds ?? []) if (id > maxId) maxId = id;
  for (const id of mesh.faceIds ?? []) if (id > maxId) maxId = id;
  for (const edge of mesh.edges ?? []) if (edge.id > maxId) maxId = edge.id;
  const id = maxId + 1;
  if (!Number.isSafeInteger(id + 1)) throw new Error('Mesh stable identifier range is exhausted');
  mesh.nextId = id + 1;
  return id;
}

/** Return a copy with stable IDs and edge/face incidence rebuilt from ordered faces. */
export function rebuildTopology(source: EditableMesh): EditableMesh {
  if (!source || !Array.isArray(source.vertices) || !Array.isArray(source.faces)) {
    throw new Error('Mesh must contain vertices and faces');
  }
  const mesh = cloneMesh(source);
  const used = new Set<number>();
  const acceptIds = (ids: number[] | undefined, count: number): ids is number[] =>
    !!ids && ids.length === count &&
    ids.every(id => Number.isSafeInteger(id) && id > 0) &&
    new Set(ids).size === ids.length;
  if (!acceptIds(mesh.vertexIds, mesh.vertices.length)) mesh.vertexIds = new Array(mesh.vertices.length).fill(0);
  if (!acceptIds(mesh.faceIds, mesh.faces.length)) mesh.faceIds = new Array(mesh.faces.length).fill(0);

  let maxId = 0;
  const assignStableIds = (ids: number[]) => {
    for (let index = 0; index < ids.length; index++) {
      let id = ids[index];
      if (!Number.isSafeInteger(id) || id <= 0 || used.has(id)) {
        do {
          id = ++maxId;
          if (!Number.isSafeInteger(id)) throw new Error('Mesh stable identifier range is exhausted');
        } while (used.has(id));
        ids[index] = id;
      }
      used.add(id);
      if (id > maxId) maxId = id;
    }
  };
  assignStableIds(mesh.vertexIds);
  assignStableIds(mesh.faceIds);

  const existing = new Map<string, number>();
  const edgeVertices = new Map<string, [number, number]>();
  for (const edge of mesh.edges ?? []) {
    if (!Array.isArray(edge.vertexIds) || edge.vertexIds.length !== 2 ||
        !edge.vertexIds.every(Number.isSafeInteger) || edge.vertexIds[0] <= 0 ||
        edge.vertexIds[1] <= 0 || edge.vertexIds[0] === edge.vertexIds[1]) continue;
    const key = edgeKey(edge.vertexIds[0], edge.vertexIds[1]);
    existing.set(key, edge.id);
    edgeVertices.set(key, [...edge.vertexIds]);
  }

  const incident = new Map<string, number[]>();
  mesh.faces.forEach((face, faceIndex) => {
    if (!Array.isArray(face) || face.length < 3) throw new Error(`Face ${faceIndex} must contain at least three vertices`);
    const faceId = mesh.faceIds![faceIndex];
    for (let index = 0; index < face.length; index++) {
      const current = face[index], next = face[(index + 1) % face.length];
      if (!Number.isInteger(current) || !Number.isInteger(next) ||
          current < 0 || next < 0 || current >= mesh.vertexIds!.length || next >= mesh.vertexIds!.length) {
        throw new Error(`Face ${faceIndex} references an invalid vertex`);
      }
      const a = mesh.vertexIds![current], b = mesh.vertexIds![next];
      if (a === b) continue;
      const key = edgeKey(a, b);
      const faces = incident.get(key) ?? [];
      faces.push(faceId);
      incident.set(key, faces);
    }
  });
  incident.forEach((_faces, key) => {
    const pair = key.split(':').map(Number) as [number, number];
    edgeVertices.set(key, pair);
  });

  const edges: MeshEdge[] = [];
  for (const [key, vertexIds] of edgeVertices) {
    let id = existing.get(key);
    if (!Number.isSafeInteger(id) || !id || used.has(id)) {
      do {
        id = ++maxId;
        if (!Number.isSafeInteger(id)) throw new Error('Mesh stable identifier range is exhausted');
      } while (used.has(id));
    }
    used.add(id);
    if (id > maxId) maxId = id;
    edges.push({ id, vertexIds, faceIds: [...(incident.get(key) ?? [])] });
  }
  if (!Number.isSafeInteger(maxId + 1)) throw new Error('Mesh stable identifier range is exhausted');
  mesh.edges = edges;
  mesh.nextId = Math.max(Number.isSafeInteger(mesh.nextId) && mesh.nextId! > 0 ? mesh.nextId! : 1, maxId + 1);
  return mesh;
}
function assertPosition(position: Vec3): void {
  if (!Array.isArray(position) || position.length !== 3 || position.some(value => !Number.isFinite(value))) {
    throw new Error('Vertex position must contain three finite coordinates');
  }
}

export function buildTopology(input: EditableMesh): MeshTopology {
  const mesh = rebuildTopology(input);
  const vertexToEdges = new Map<number, number[]>((mesh.vertexIds ?? []).map(id => [id, []]));
  const vertexToFaces = new Map<number, number[]>((mesh.vertexIds ?? []).map(id => [id, []]));
  const edgeToFaces = new Map<number, number[]>();
  const faceToEdges = new Map<number, number[]>();
  const edgeByKey = new Map<string, MeshEdge>();
  const edgeById = new Map<number, MeshEdge>();
  mesh.edges!.forEach(edge => {
    edgeByKey.set(edgeKey(...edge.vertexIds), edge);
    edgeById.set(edge.id, edge);
    edgeToFaces.set(edge.id, [...edge.faceIds]);
    for (const vertexId of edge.vertexIds) vertexToEdges.get(vertexId)?.push(edge.id);
  });
  mesh.faces.forEach((face, faceIndex) => {
    const faceId = mesh.faceIds![faceIndex];
    const faceEdges: number[] = [];
    face.forEach((vertexIndex, i) => {
      const vertexId = mesh.vertexIds![vertexIndex];
      vertexToFaces.get(vertexId)?.push(faceId);
      const nextId = mesh.vertexIds![face[(i + 1) % face.length]];
      const edge = edgeByKey.get(edgeKey(vertexId, nextId));
      if (edge) faceEdges.push(edge.id);
    });
    faceToEdges.set(faceId, faceEdges);
  });
  const unseen = new Set(mesh.vertexIds);
  const connectedComponents: number[][] = [];
  while (unseen.size) {
    const start = unseen.values().next().value as number;
    unseen.delete(start);
    const component: number[] = [], queue = [start];
    while (queue.length) {
      const vertexId = queue.pop()!;
      component.push(vertexId);
      for (const edgeId of vertexToEdges.get(vertexId) ?? []) {
        const edge = edgeById.get(edgeId)!;
        const other = edge.vertexIds[0] === vertexId ? edge.vertexIds[1] : edge.vertexIds[0];
        if (unseen.delete(other)) queue.push(other);
      }
    }
    connectedComponents.push(component);
  }
  return {
    edges: mesh.edges!, vertexToEdges, vertexToFaces, edgeToFaces, faceToEdges, connectedComponents,
    boundaryEdgeIds: mesh.edges!.filter(edge => edge.faceIds.length === 1).map(edge => edge.id),
    nonManifoldEdgeIds: mesh.edges!.filter(edge => edge.faceIds.length > 2).map(edge => edge.id),
    isolatedVertexIds: mesh.vertices.flatMap((_vertex, index) => {
      const id = mesh.vertexIds![index];
      return (vertexToEdges.get(id)?.length ?? 0) === 0 && (vertexToFaces.get(id)?.length ?? 0) === 0 ? [id] : [];
    }),
  };
}

export function validateMesh(mesh: EditableMesh): void {
  if (!mesh || !Array.isArray(mesh.vertices) || !Array.isArray(mesh.faces)) throw new Error('Mesh must contain vertices and faces');
  mesh.vertices.forEach((vertex, index) => {
    if (!Array.isArray(vertex) || vertex.length !== 3 || vertex.some(value => !Number.isFinite(value))) throw new Error(`Vertex ${index} must contain three finite coordinates`);
  });
  mesh.faces.forEach((face, faceIndex) => {
    if (!Array.isArray(face) || face.length < 3) throw new Error(`Face ${faceIndex} must contain at least three vertices`);
    if (new Set(face).size !== face.length) throw new Error(`Face ${faceIndex} contains duplicate vertex indices`);
    face.forEach(index => {
      if (!Number.isInteger(index) || index < 0 || index >= mesh.vertices.length) throw new Error(`Face ${faceIndex} references an invalid vertex`);
    });
    let areaVector: Vec3 = [0, 0, 0];
    for (let i = 0; i < face.length; i++) {
      const current = mesh.vertices[face[i]], next = mesh.vertices[face[(i + 1) % face.length]];
      areaVector = add(areaVector, cross(current, next));
      if (length(sub(current, next)) < EPSILON) throw new Error(`Face ${faceIndex} contains a zero-length edge`);
    }
    if (length(areaVector) < EPSILON) throw new Error(`Face ${faceIndex} is degenerate`);
  });
  if (mesh.vertexIds || mesh.faceIds || mesh.edges) {
    const validStableIds = (ids: number[] | undefined, count: number): boolean =>
      ids === undefined || (ids.length === count && ids.every(id => Number.isSafeInteger(id) && id > 0) && new Set(ids).size === ids.length);
    if (!validStableIds(mesh.vertexIds, mesh.vertices.length)) throw new Error('Vertex identifiers must be positive safe integers, unique, and match vertices');
    if (!validStableIds(mesh.faceIds, mesh.faces.length)) throw new Error('Face identifiers must be positive safe integers, unique, and match faces');
    const normalized = rebuildTopology(mesh);
    const seen = new Set<number>([...(mesh.vertexIds ?? []), ...(mesh.faceIds ?? [])]);
    if (seen.size !== (mesh.vertexIds?.length ?? 0) + (mesh.faceIds?.length ?? 0)) throw new Error('Vertex and face identifiers must be globally unique');
    const knownVertices = new Set(normalized.vertexIds);
    for (const edge of mesh.edges ?? []) {
      if (!Number.isSafeInteger(edge.id) || edge.id <= 0 || seen.has(edge.id)) throw new Error('Edge identifiers must be valid and globally unique');
      seen.add(edge.id);
      if (!Array.isArray(edge.vertexIds) || edge.vertexIds.length !== 2 || edge.vertexIds[0] === edge.vertexIds[1] || edge.vertexIds.some(id => !knownVertices.has(id))) throw new Error('Edge references invalid vertices');
    }
  }
}

export function analyzeMesh(mesh: EditableMesh): MeshTopology {
  validateMesh(mesh);
  return buildTopology(mesh);
}

export function createEmptyMesh(): EditableMesh {
  return rebuildTopology({ vertices: [], faces: [], vertexIds: [], faceIds: [], edges: [], nextId: 1 });
}

export function createPlaneMesh(size = 2): EditableMesh {
  if (!Number.isFinite(size) || size <= 0) throw new Error('Plane size must be a positive finite number');
  const h = size / 2;
  return rebuildTopology({ vertices: [[-h, 0, -h], [h, 0, -h], [h, 0, h], [-h, 0, h]], faces: [[0, 3, 2, 1]] });
}

export function createCubeMesh(size = 2): EditableMesh {
  if (!Number.isFinite(size) || size <= 0) throw new Error('Cube size must be a positive finite number');
  const h = size / 2;
  return rebuildTopology({
    vertices: [[-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h], [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]],
    faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [0, 1, 5, 4], [3, 7, 6, 2]],
  });
}

export function faceNormal(mesh: EditableMesh, faceIndex: number): Vec3 {
  const face = mesh.faces[faceIndex];
  if (!face || face.length < 3) throw new Error('Face does not exist or is invalid');
  let normal: Vec3 = [0, 0, 0];
  for (let i = 0; i < face.length; i++) normal = add(normal, cross(mesh.vertices[face[i]], mesh.vertices[face[(i + 1) % face.length]]));
  return normalize(normal);
}

export function triangulateMesh(mesh: EditableMesh): number[] {
  validateMesh(mesh);
  const triangles: number[] = [];
  mesh.faces.forEach((face, faceIndex) => {
    const normal = faceNormal(mesh, faceIndex);
    const dropAxis = normal.reduce((best, value, index) =>
      Math.abs(value) > Math.abs(normal[best]) ? index : best, 0);
    const points = face.map(index => {
      const vertex = mesh.vertices[index];
      return dropAxis === 0 ? { index, x: vertex[1], y: vertex[2] }
        : dropAxis === 1 ? { index, x: vertex[0], y: vertex[2] }
        : { index, x: vertex[0], y: vertex[1] };
    });
    const area = points.reduce((sum, point, index) => {
      const next = points[(index + 1) % points.length];
      return sum + point.x * next.y - next.x * point.y;
    }, 0);
    if (Math.abs(area) < EPSILON) throw new Error('Cannot triangulate polygon: projected area is zero');
    const ccw = area > 0;
    const cross2d = (a: typeof points[number], b: typeof points[number], p: typeof points[number]) =>
      (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const insideTriangle = (p: typeof points[number], a: typeof points[number], b: typeof points[number], c: typeof points[number]) => {
      const ab = cross2d(a, b, p), bc = cross2d(b, c, p), ca = cross2d(c, a, p);
      return ccw ? ab >= -EPSILON && bc >= -EPSILON && ca >= -EPSILON
        : ab <= EPSILON && bc <= EPSILON && ca <= EPSILON;
    };
    const remaining = [...points];
    while (remaining.length > 3) {
      let clipped = false;
      for (let i = 0; i < remaining.length; i++) {
        const a = remaining[(i + remaining.length - 1) % remaining.length];
        const b = remaining[i];
        const c = remaining[(i + 1) % remaining.length];
        const turn = cross2d(a, b, c);
        if ((ccw && turn <= EPSILON) || (!ccw && turn >= -EPSILON)) continue;
        const contains = remaining.some((p, j) =>
          j !== i && j !== (i + 1) % remaining.length && j !== (i + remaining.length - 1) % remaining.length &&
          insideTriangle(p, a, b, c));
        if (contains) continue;
        triangles.push(a.index, b.index, c.index);
        remaining.splice(i, 1);
        clipped = true;
        break;
      }
      if (!clipped) throw new Error('Cannot triangulate polygon: invalid or self-intersecting face');
    }
    triangles.push(remaining[0].index, remaining[1].index, remaining[2].index);
  });
  return triangles;
}
export function finalize(vertices: Vec3[], faces: MeshFace[], source: EditableMesh, vertexIds?: number[], faceIds?: number[], edges?: MeshEdge[]): EditableMesh {
  const result = rebuildTopology({ vertices, faces, vertexIds: vertexIds ?? source.vertexIds, faceIds, edges: edges ?? source.edges, nextId: source.nextId });
  validateMesh(result);
  return result;
}

export function addVertex(mesh: EditableMesh, position: Vec3): { mesh: EditableMesh; vertexId: number } {
  validateMesh(mesh); assertPosition(position);
  const result = rebuildTopology(mesh), id = allocateId(result);
  result.vertices.push([...position] as Vec3); result.vertexIds!.push(id);
  return { mesh: rebuildTopology(result), vertexId: id };
}

export function addEdge(mesh: EditableMesh, vertexAId: number, vertexBId: number): { mesh: EditableMesh; edgeId: number } {
  validateMesh(mesh);
  if (vertexAId === vertexBId) throw new Error('An edge must connect two different vertices');
  const result = rebuildTopology(mesh), known = new Set(result.vertexIds);
  if (!known.has(vertexAId) || !known.has(vertexBId)) throw new Error('Edge references a vertex that does not exist');
  const existing = result.edges!.find(edge => edgeKey(...edge.vertexIds) === edgeKey(vertexAId, vertexBId));
  if (existing) return { mesh: result, edgeId: existing.id };
  const edgeId = allocateId(result);
  result.edges!.push({ id: edgeId, vertexIds: [vertexAId, vertexBId], faceIds: [] });
  return { mesh: rebuildTopology(result), edgeId };
}

export function createFace(mesh: EditableMesh, orderedVertexIds: number[]): { mesh: EditableMesh; faceId: number } {
  validateMesh(mesh);
  const result = rebuildTopology(mesh);
  if (orderedVertexIds.length < 3 || new Set(orderedVertexIds).size !== orderedVertexIds.length) throw new Error('A face needs at least three distinct vertices');
  const indexes = orderedVertexIds.map(id => result.vertexIds!.indexOf(id));
  if (indexes.some(index => index < 0)) throw new Error('Face references a vertex that does not exist');
  const id = allocateId(result);
  const candidate = rebuildTopology({ ...result, faces: [...result.faces, indexes], faceIds: [...result.faceIds!, id] });
  validateMesh(candidate);
  return { mesh: candidate, faceId: id };
}

export function removeFace(mesh: EditableMesh, faceId: number): EditableMesh {
  validateMesh(mesh);
  const source = rebuildTopology(mesh);
  const index = source.faceIds!.indexOf(faceId);
  if (index < 0) throw new Error('Face does not exist');
  return finalize(source.vertices, source.faces.filter((_face, i) => i !== index), source,
    source.vertexIds, source.faceIds!.filter((_id, i) => i !== index), source.edges ?? []);
}

export function removeEdge(mesh: EditableMesh, edgeId: number): EditableMesh {
  validateMesh(mesh);
  const source = rebuildTopology(mesh);
  const edge = source.edges!.find(item => item.id === edgeId);
  if (!edge) throw new Error('Edge does not exist');
  if (edge.faceIds.length > 2) throw new Error('Cannot delete a non-manifold edge; repair its incident faces first');
  if (edge.faceIds.length === 2) {
    const a = source.vertexIds!.indexOf(edge.vertexIds[0]);
    const b = source.vertexIds!.indexOf(edge.vertexIds[1]);
    const faceIndexes = edge.faceIds.map(id => source.faceIds!.indexOf(id));
    const first = source.faces[faceIndexes[0]];
    const second = source.faces[faceIndexes[1]];
    const boundaryPath = (face: MeshFace, from: number, to: number): number[] => {
      const start = face.indexOf(from);
      if (start < 0 || !face.includes(to)) throw new Error('Edge incidence is inconsistent');
      const path = [from];
      for (let step = 1; step <= face.length; step++) {
        const vertex = face[(start - step + face.length) % face.length];
        path.push(vertex);
        if (vertex === to) return path;
      }
      throw new Error('Cannot trace edge boundary');
    };
    const merged = [
      ...boundaryPath(first, a, b).slice(0, -1),
      ...boundaryPath(second, b, a).slice(0, -1),
    ];
    if (merged.length < 3 || new Set(merged).size !== merged.length) {
      throw new Error('Edge deletion would create an invalid face');
    }
    const faces = source.faces.filter((_face, index) => !faceIndexes.includes(index));
    faces.push(merged);
    const faceIds = source.faceIds!.filter((_id, index) => !faceIndexes.includes(index));
    faceIds.push(allocateId(source));
    return finalize(source.vertices, faces, source, source.vertexIds, faceIds,
      source.edges!.filter(item => item.id !== edgeId));
  }
  if (edge.faceIds.length === 1) {
    const faceId = edge.faceIds[0];
    const faceIndex = source.faceIds!.indexOf(faceId);
    return finalize(source.vertices, source.faces.filter((_face, index) => index !== faceIndex), source,
      source.vertexIds, source.faceIds!.filter(id => id !== faceId), source.edges!.filter(item => item.id !== edgeId));
  }
  return finalize(source.vertices, source.faces, source, source.vertexIds, source.faceIds,
    source.edges!.filter(item => item.id !== edgeId));
}

export function removeVertex(mesh: EditableMesh, vertexId: number): EditableMesh {
  validateMesh(mesh);
  const source = rebuildTopology(mesh);
  const removedIndex = source.vertexIds!.indexOf(vertexId);
  if (removedIndex < 0) throw new Error('Vertex does not exist');
  const keptIndices = source.vertices.map((_vertex, index) => index).filter(index => index !== removedIndex);
  const remap = new Map(keptIndices.map((oldIndex, newIndex) => [oldIndex, newIndex]));
  const keptFaces: MeshFace[] = [], keptFaceIds: number[] = [];
  source.faces.forEach((face, index) => {
    if (face.includes(removedIndex)) return;
    keptFaces.push(face.map(vertexIndex => remap.get(vertexIndex)!)); keptFaceIds.push(source.faceIds![index]);
  });
  const edges = source.edges!.filter(edge => !edge.vertexIds.includes(vertexId));
  return finalize(keptIndices.map(index => source.vertices[index]), keptFaces, source,
    keptIndices.map(index => source.vertexIds![index]), keptFaceIds, edges);
}

export function updateVertexPosition(mesh: EditableMesh, vertexId: number, position: Vec3): EditableMesh {
  validateMesh(mesh); assertPosition(position);
  const source = rebuildTopology(mesh);
  const index = source.vertexIds!.indexOf(vertexId);
  if (index < 0) throw new Error('Vertex does not exist');
  const vertices = source.vertices.map(vertex => [...vertex] as Vec3); vertices[index] = [...position] as Vec3;
  return finalize(vertices, source.faces, source, source.vertexIds, source.faceIds, source.edges);
}

export function removeOrphanedGeometry(mesh: EditableMesh): EditableMesh {
  validateMesh(mesh);
  const source = rebuildTopology(mesh);
  const topology = buildTopology(source), used = new Set<number>();
  topology.edges.forEach(edge => edge.vertexIds.forEach(id => used.add(id)));
  const keep = source.vertexIds!.map((id, index) => ({ id, index })).filter(item => used.has(item.id));
  const remap = new Map(keep.map((item, index) => [item.index, index]));
  const faces: MeshFace[] = [], faceIds: number[] = [];
  source.faces.forEach((face, index) => { if (face.every(vertexIndex => remap.has(vertexIndex))) { faces.push(face.map(vertexIndex => remap.get(vertexIndex)!)); faceIds.push(source.faceIds![index]); } });
  const ids = new Set(keep.map(item => item.id));
  return finalize(keep.map(item => source.vertices[item.index]), faces, source, keep.map(item => item.id), faceIds,
    source.edges!.filter(edge => edge.vertexIds.every(id => ids.has(id))));
}

export function mergeVertices(mesh: EditableMesh, keepVertexId: number, mergeVertexId: number): EditableMesh {
  validateMesh(mesh);
  if (keepVertexId === mergeVertexId) throw new Error('Choose two different vertices to merge');
  // Normalize legacy meshes before using stable IDs.
  const source = rebuildTopology(mesh);
  const keepIndex = source.vertexIds!.indexOf(keepVertexId), mergeIndex = source.vertexIds!.indexOf(mergeVertexId);
  if (keepIndex < 0 || mergeIndex < 0) throw new Error('Vertex does not exist');

  const mergedIndex = keepIndex < mergeIndex ? keepIndex : keepIndex - 1;
  const vertices = source.vertices.filter((_vertex, index) => index !== mergeIndex).map(vertex => [...vertex] as Vec3);
  const mapIndex = (index: number): number => index === mergeIndex ? mergedIndex : index < mergeIndex ? index : index - 1;
  const faces: MeshFace[] = [], faceIds: number[] = [];
  source.faces.forEach((face, index) => {
    const mapped = face.map(mapIndex);
    // A face collapsed by the merge is removed rather than left degenerate.
    if (new Set(mapped).size >= 3 && new Set(mapped).size === mapped.length) {
      faces.push(mapped);
      faceIds.push(source.faceIds![index]);
    }
  });

  const vertexIds = source.vertexIds!.filter(id => id !== mergeVertexId);
  const edges = (source.edges ?? []).flatMap(edge => {
    const a = edge.vertexIds[0] === mergeVertexId ? keepVertexId : edge.vertexIds[0];
    const b = edge.vertexIds[1] === mergeVertexId ? keepVertexId : edge.vertexIds[1];
    return a === b ? [] : [{ ...edge, vertexIds: [a, b] as [number, number] }];
  });
  return finalize(vertices, faces, source, vertexIds, faceIds, edges);
}

export { extrudeFace, insetFace, bevelFace, subdivideMesh } from './mesh-ops.ts';
