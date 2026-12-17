import {
  type EditableMesh,
  type MeshFace,
  type Vec3,
  validateMesh,
  faceNormal,
  rebuildTopology,
  EPSILON,
  add,
  scale,
  edgeKey,
  allocateId,
  finalize,
} from './mesh-core.ts';

export function extrudeFace(mesh: EditableMesh, faceIndex: number, distance: number): EditableMesh {
  validateMesh(mesh);
  const source = rebuildTopology(mesh);
  if (!Number.isFinite(distance) || Math.abs(distance) < EPSILON) throw new Error('Extrusion distance must be finite and non-zero');
  const sourceFace = source.faces[faceIndex];
  if (!sourceFace) throw new Error('Face does not exist');
  const normal = faceNormal(source, faceIndex);
  const vertices = source.vertices.map(vertex => [...vertex] as Vec3), vertexIds = [...source.vertexIds!];
  const nextIdMesh = rebuildTopology(source);
  const cap = sourceFace.map(index => { vertices.push(add(vertices[index], scale(normal, distance))); const id = allocateId(nextIdMesh); vertexIds.push(id); return vertices.length - 1; });
  const faces = source.faces.filter((_face, index) => index !== faceIndex).map(face => [...face]);
  const faceIds = source.faceIds!.filter((_id, index) => index !== faceIndex);
  for (let i = 0; i < sourceFace.length; i++) {
    const next = (i + 1) % sourceFace.length;
    faces.push([sourceFace[i], sourceFace[next], cap[next], cap[i]]);
    faceIds.push(allocateId(nextIdMesh));
  }
  faces.push(cap.slice());
  faceIds.push(allocateId(nextIdMesh));
  return finalize(vertices, faces, { ...source, nextId: nextIdMesh.nextId }, vertexIds, faceIds, source.edges);
}

export function insetFace(mesh: EditableMesh, faceIndex: number, amount: number): EditableMesh {
  validateMesh(mesh);
  const source = rebuildTopology(mesh);
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 0.5) throw new Error('Inset amount must be between 0 and 0.5');
  const sourceFace = source.faces[faceIndex];
  if (!sourceFace) throw new Error('Face does not exist');
  const center = scale(sourceFace.reduce<Vec3>((sum, index) => add(sum, source.vertices[index]), [0, 0, 0]), 1 / sourceFace.length);
  const vertices = source.vertices.map(vertex => [...vertex] as Vec3), vertexIds = [...source.vertexIds!];
  const nextIdMesh = rebuildTopology(source);
  const inset = sourceFace.map(index => {
    const p = source.vertices[index];
    vertices.push(add(p, scale(add(center, scale(p, -1)), amount)));
    const id = allocateId(nextIdMesh);
    vertexIds.push(id);
    return vertices.length - 1;
  });
  const faces = source.faces.filter((_face, index) => index !== faceIndex).map(face => [...face]);
  const faceIds = source.faceIds!.filter((_id, index) => index !== faceIndex);
  for (let i = 0; i < sourceFace.length; i++) {
    const next = (i + 1) % sourceFace.length;
    faces.push([sourceFace[i], sourceFace[next], inset[next], inset[i]]);
    faceIds.push(allocateId(nextIdMesh));
  }
  faces.push(inset);
  faceIds.push(allocateId(nextIdMesh));
  return finalize(vertices, faces, { ...source, nextId: nextIdMesh.nextId }, vertexIds, faceIds, source.edges);
}

export function bevelFace(mesh: EditableMesh, faceIndex: number, offset: number, height: number): EditableMesh {
  validateMesh(mesh);
  const source = rebuildTopology(mesh);
  if (!Number.isFinite(offset) || offset <= 0 || !Number.isFinite(height)) throw new Error('Bevel offset must be positive and height finite');
  const sourceFace = source.faces[faceIndex];
  if (!sourceFace) throw new Error('Face does not exist');
  const normal = faceNormal(source, faceIndex);
  const center = scale(sourceFace.reduce<Vec3>((sum, index) => add(sum, source.vertices[index]), [0, 0, 0]), 1 / sourceFace.length);
  const vertices = source.vertices.map(vertex => [...vertex] as Vec3), vertexIds = [...source.vertexIds!];
  const nextIdMesh = rebuildTopology(source);
  const beveled = sourceFace.map(index => {
    const p = source.vertices[index];
    const toCenter = add(center, scale(p, -1));
    const inset = add(p, scale(toCenter, offset));
    vertices.push(add(inset, scale(normal, height)));
    const id = allocateId(nextIdMesh);
    vertexIds.push(id);
    return vertices.length - 1;
  });
  const faces = source.faces.filter((_face, index) => index !== faceIndex).map(face => [...face]);
  const faceIds = source.faceIds!.filter((_id, index) => index !== faceIndex);
  for (let i = 0; i < sourceFace.length; i++) {
    const next = (i + 1) % sourceFace.length;
    faces.push([sourceFace[i], sourceFace[next], beveled[next], beveled[i]]);
    faceIds.push(allocateId(nextIdMesh));
  }
  faces.push(beveled);
  faceIds.push(allocateId(nextIdMesh));
  return finalize(vertices, faces, { ...source, nextId: nextIdMesh.nextId }, vertexIds, faceIds, source.edges);
}

export function subdivideMesh(mesh: EditableMesh): EditableMesh {
  validateMesh(mesh);
  const result = rebuildTopology(mesh);
  const vertices = result.vertices.map(v => [...v] as Vec3);
  const vertexIds = [...result.vertexIds!];
  const allocator = rebuildTopology(result), midpointByEdge = new Map<string, number>();
  for (const edge of result.edges!) {
    const a = result.vertexIds!.indexOf(edge.vertexIds[0]), b = result.vertexIds!.indexOf(edge.vertexIds[1]);
    midpointByEdge.set(edgeKey(a, b), vertices.length);
    vertices.push(scale(add(vertices[a], vertices[b]), 0.5));
    vertexIds.push(allocateId(allocator));
  }
  const faces: MeshFace[] = [], faceIds: number[] = [];
  result.faces.forEach(face => {
    const center = scale(face.reduce<Vec3>((sum, index) => add(sum, result.vertices[index]), [0, 0, 0]), 1 / face.length);
    const centerIndex = vertices.length;
    vertices.push(center);
    vertexIds.push(allocateId(allocator));
    face.forEach((vertex, i) => {
      const next = face[(i + 1) % face.length];
      const midpoint = midpointByEdge.get(edgeKey(vertex, next));
      if (midpoint === undefined) throw new Error('Cannot subdivide: face edge is missing');
      faces.push([vertex, midpoint, centerIndex, midpointByEdge.get(edgeKey(face[(i + face.length - 1) % face.length], vertex))!]);
      faceIds.push(allocateId(allocator));
    });
  });
  return finalize(vertices, faces, { ...result, nextId: allocator.nextId }, vertexIds, faceIds, []);
}
