import {
  type EditableMesh,
  type MeshFace,
  type Vec3,
  buildTopology,
  edgeKey,
  faceNormal,
  finalize,
  rebuildTopology,
  validateMesh,
  allocateId,
  mergeVertices,
  triangulateMesh,
} from './mesh-core.ts';

export type ElementMode = 'vertex' | 'edge' | 'face';
export type ElementSelection = { mode: ElementMode; ids: Set<number> };

export function createElementSelection(mode: ElementMode, ids: Iterable<number> = []): ElementSelection {
  return { mode, ids: new Set(ids) };
}

export function updateElementSelection(selection: ElementSelection, id: number, additive = false): ElementSelection {
  const ids = additive ? new Set(selection.ids) : new Set<number>();
  if (additive && ids.has(id)) ids.delete(id); else ids.add(id);
  return { mode: selection.mode, ids };
}

export function clearElementSelection(selection: ElementSelection): ElementSelection {
  return { mode: selection.mode, ids: new Set() };
}

export function switchElementMode(_selection: ElementSelection, mode: ElementMode): ElementSelection {
  return { mode, ids: new Set() };
}

function indexForVertex(mesh: EditableMesh, id: number): number {
  const index = rebuildTopology(mesh).vertexIds!.indexOf(id);
  if (index < 0) throw new Error('Vertex does not exist');
  return index;
}
function edgeForId(mesh: EditableMesh, id: number) {
  const edge = rebuildTopology(mesh).edges!.find(item => item.id === id);
  if (!edge) throw new Error('Edge does not exist');
  return edge;
}

export function mergeVerticesWithinDistance(mesh: EditableMesh, distance: number, vertexIds?: Iterable<number>): EditableMesh {
  validateMesh(mesh);
  if (!Number.isFinite(distance) || distance < 0) throw new Error('Merge distance must be non-negative');
  let result = rebuildTopology(mesh);
  const allowed = vertexIds ? new Set(vertexIds) : new Set(result.vertexIds);
  let changed = true;
  while (changed) {
    changed = false;
    for (let a = 0; a < result.vertices.length && !changed; a++) for (let b = a + 1; b < result.vertices.length; b++) {
      if (!allowed.has(result.vertexIds![a]) || !allowed.has(result.vertexIds![b])) continue;
      const p = result.vertices[a], q = result.vertices[b];
      if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) <= distance) {
        const keep = result.vertexIds![a], remove = result.vertexIds![b];
        result = mergeVertices(result, keep, remove); changed = true; break;
      }
    }
  }
  return result;
}


export function splitEdge(mesh: EditableMesh, edgeId: number, ratio = 0.5): EditableMesh {
  validateMesh(mesh); if (!Number.isFinite(ratio) || ratio <= 0 || ratio >= 1) throw new Error('Split ratio must be between 0 and 1');
  const source = rebuildTopology(mesh), edge = edgeForId(source, edgeId), a = source.vertexIds!.indexOf(edge.vertexIds[0]), b = source.vertexIds!.indexOf(edge.vertexIds[1]);
  const vertices = source.vertices.map(v => [...v] as Vec3); vertices.push([source.vertices[a][0] * (1 - ratio) + source.vertices[b][0] * ratio, source.vertices[a][1] * (1 - ratio) + source.vertices[b][1] * ratio, source.vertices[a][2] * (1 - ratio) + source.vertices[b][2] * ratio]);
  const newVertexId = allocateId(source);
  const vertexIds = [...source.vertexIds!, newVertexId];
  const faces = source.faces.map(face => { const out: number[] = []; for (let i = 0; i < face.length; i++) { const next = (i + 1) % face.length; out.push(face[i]); if (edgeKey(face[i], face[next]) === edgeKey(a, b)) out.push(vertices.length - 1); } return out; });
  const edges = source.edges!.filter(item => item.id !== edgeId);
  edges.push(
    { id: allocateId(source), vertexIds: [edge.vertexIds[0], newVertexId], faceIds: [] },
    { id: allocateId(source), vertexIds: [newVertexId, edge.vertexIds[1]], faceIds: [] },
  );
  return finalize(vertices, faces, source, vertexIds, source.faceIds, edges);
}

export function dissolveEdge(mesh: EditableMesh, edgeId: number): EditableMesh {
  validateMesh(mesh); const source = rebuildTopology(mesh), edge = edgeForId(source, edgeId);
  if (edge.faceIds.length !== 2) throw new Error('Only manifold interior edges can be dissolved');
  const a = source.vertexIds!.indexOf(edge.vertexIds[0]), b = source.vertexIds!.indexOf(edge.vertexIds[1]);
  const fi = edge.faceIds.map(id => source.faceIds!.indexOf(id));
  const first = source.faces[fi[0]], second = source.faces[fi[1]];
  // Follow the non-shared side of each face in reverse winding so the
  // two boundary paths join into one correctly ordered polygon.
  const boundaryPath = (face: MeshFace, from: number, to: number): number[] => {
    const start = face.indexOf(from);
    if (start < 0 || !face.includes(to)) throw new Error('Dissolve edge is not part of both incident faces');
    const path = [from];
    for (let step = 1; step <= face.length; step++) {
      const vertex = face[(start - step + face.length) % face.length];
      path.push(vertex);
      if (vertex === to) return path;
    }
    throw new Error('Cannot trace dissolve boundary');
  };
  const firstPath = boundaryPath(first, a, b);
  const secondPath = boundaryPath(second, b, a);
  const merged = [...firstPath.slice(0, -1), ...secondPath.slice(0, -1)];
  if (new Set(merged).size < 3) throw new Error('Dissolve would create a degenerate face');
  const faces = source.faces.filter((_f, i) => !fi.includes(i)); faces.push(merged);
  const ids = source.faceIds!.filter((_id, i) => !fi.includes(i)); ids.push(allocateId(source));
  return finalize(source.vertices, faces, source, source.vertexIds, ids, source.edges!.filter(item => item.id !== edgeId));
}

export function splitVertex(mesh: EditableMesh, vertexId: number, faceIds: Iterable<number>): EditableMesh {
  validateMesh(mesh); const source = rebuildTopology(mesh), index = indexForVertex(source, vertexId), selected = new Set(faceIds);
  const vertices = source.vertices.map(v => [...v] as Vec3); vertices.push([...source.vertices[index]] as Vec3);
  const newIndex = vertices.length - 1, newId = allocateId(source), faces = source.faces.map((face, i) => selected.has(source.faceIds![i]) ? face.map(v => v === index ? newIndex : v) : [...face]);
  const selectedFaceSet = new Set([...selected].filter(id => source.faceIds!.includes(id)));
  const duplicatedEdges = source.edges!.flatMap(edge => {
    if (!edge.vertexIds.includes(vertexId)) return [];
    const selectedIncidence = edge.faceIds.filter(id => selectedFaceSet.has(id));
    if (selectedIncidence.length === 0) return [];
    const other = edge.vertexIds[0] === vertexId ? edge.vertexIds[1] : edge.vertexIds[0];
    return [{ id: allocateId(source), vertexIds: [newId, other] as [number, number], faceIds: selectedIncidence }];
  });
  return finalize(vertices, faces, source, [...source.vertexIds!, newId], source.faceIds, [...source.edges!, ...duplicatedEdges]);
}

export function recalculateNormals(mesh: EditableMesh): Vec3[] { validateMesh(mesh); return mesh.faces.map((_face, i) => faceNormal(mesh, i)); }

export function triangulateConcaveMesh(mesh: EditableMesh): number[] {
  return triangulateMesh(mesh);
}

export function edgeSelectionTopology(mesh: EditableMesh, selection: ElementSelection) { if (selection.mode !== 'edge') throw new Error('Selection is not in edge mode'); return buildTopology(mesh).edges.filter(edge => selection.ids.has(edge.id)); }
export function selectedFaceNormals(mesh: EditableMesh, selection: ElementSelection) { if (selection.mode !== 'face') throw new Error('Selection is not in face mode'); const source = rebuildTopology(mesh); return source.faces.flatMap((_, i) => selection.ids.has(source.faceIds![i]) ? [faceNormal(source, i)] : []); }
