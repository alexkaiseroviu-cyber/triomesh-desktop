import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addEdge, addVertex, analyzeMesh, buildTopology, createCubeMesh, createFace, createPlaneMesh,
  extrudeFace, faceNormal, insetFace, bevelFace, mergeVertices, rebuildTopology, removeEdge,
  removeFace, removeOrphanedGeometry, removeVertex, subdivideMesh, triangulateMesh,
  updateVertexPosition, validateMesh,
} from '../src/engine/mesh-core.ts';

test('cube has a valid closed six-face topology and stable IDs', () => {
  const cube = createCubeMesh(); validateMesh(cube);
  assert.equal(cube.vertices.length, 8); assert.equal(cube.faces.length, 6);
  assert.equal(cube.edges?.length, 12); assert.equal(triangulateMesh(cube).length, 36);
  const topology = analyzeMesh(cube);
  assert.equal(topology.boundaryEdgeIds.length, 0); assert.equal(topology.nonManifoldEdgeIds.length, 0);
  assert.equal(topology.connectedComponents.length, 1);
  assert.equal(new Set(cube.vertexIds).size, 8);
});

test('core triangulation handles concave polygons in all principal planes', () => {
  const polygons = [
    [[0, 0, 0], [2, 0, 0], [2, 2, 0], [1, 1, 0], [0, 2, 0]],
    [[0, 0, 0], [2, 0, 0], [2, 0, 2], [1, 0, 1], [0, 0, 2]],
    [[0, 0, 0], [0, 2, 0], [0, 2, 2], [0, 1, 1], [0, 0, 2]],
  ];
  for (const vertices of polygons) {
    const triangles = triangulateMesh({ vertices, faces: [[0, 1, 2, 3, 4]] });
    assert.equal(triangles.length, 9);
    for (let i = 0; i < triangles.length; i += 3) {
      const [a, b, c] = triangles.slice(i, i + 3).map(index => vertices[index]);
      const ab = a.map((value, axis) => b[axis] - value);
      const ac = a.map((value, axis) => c[axis] - value);
      const cross = [
        ab[1] * ac[2] - ab[2] * ac[1],
        ab[2] * ac[0] - ab[0] * ac[2],
        ab[0] * ac[1] - ab[1] * ac[0],
      ];
      assert.ok(Math.hypot(...cross) > 1e-8);
    }
  }
});

test('face normal is unit length and points outward', () => {
  const normal = faceNormal(createCubeMesh(), 1);
  assert.ok(Math.abs(Math.hypot(...normal) - 1) < 1e-8); assert.ok(normal[2] > 0.99);
});

test('plane adjacency and boundaries are correct', () => {
  const plane = createPlaneMesh(); const topology = analyzeMesh(plane);
  assert.equal(plane.edges?.length, 4); assert.equal(topology.boundaryEdgeIds.length, 4);
  assert.equal(topology.vertexToFaces.get(plane.vertexIds[0])?.length, 1);
  assert.equal(topology.faceToEdges.get(plane.faceIds[0])?.length, 4);
});

test('edge and vertex creation maintains valid adjacency', () => {
  let mesh = rebuildTopology({ vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [] });
  const result = addEdge(mesh, mesh.vertexIds[0], mesh.vertexIds[1]); mesh = result.mesh;
  assert.equal(analyzeMesh(mesh).vertexToEdges.get(mesh.vertexIds[0])?.length, 1);
  const added = addVertex(mesh, [2, 0, 0]); mesh = added.mesh;
  assert.ok(mesh.vertexIds.includes(added.vertexId));
  assert.equal(analyzeMesh(mesh).isolatedVertexIds.length, 2);
});

test('valid face creation links ordered vertex, edge, and face adjacency', () => {
  const mesh = createPlaneMesh();
  const created = createFace({ vertices: [...mesh.vertices, [3, 0, 0]], faces: [], vertexIds: [...mesh.vertexIds, 99], faceIds: [], edges: [], nextId: 100 }, [mesh.vertexIds[0], mesh.vertexIds[1], 99]);
  validateMesh(created.mesh);
  assert.equal(created.mesh.faces.length, 1);
  assert.equal(buildTopology(created.mesh).faceToEdges.get(created.faceId)?.length, 3);
});

test('invalid faces and degenerate updates fail without mutating input', () => {
  const mesh = createPlaneMesh(); const original = JSON.stringify(mesh);
  assert.throws(() => createFace(mesh, [mesh.vertexIds[0], mesh.vertexIds[0], mesh.vertexIds[1]]));
  assert.throws(() => createFace(mesh, [mesh.vertexIds[0], 999, mesh.vertexIds[2]]));
  assert.throws(() => updateVertexPosition(mesh, mesh.vertexIds[0], [NaN, 0, 0]));
  assert.equal(JSON.stringify(mesh), original);
});

test('boundary and non-manifold edge detection works', () => {
  const plane = createPlaneMesh(); assert.equal(analyzeMesh(plane).boundaryEdgeIds.length, 4);
  const nonManifold = rebuildTopology({
    vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1]],
    faces: [[0, 1, 2], [1, 0, 3], [0, 1, 4]],
  });
  const topology = analyzeMesh(nonManifold);
  assert.equal(topology.nonManifoldEdgeIds.length, 1);
  assert.equal(topology.edgeToFaces.get(topology.nonManifoldEdgeIds[0])?.length, 3);
});

test('disconnected components and isolated vertices are identified', () => {
  const mesh = rebuildTopology({ vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [5, 0, 0], [6, 0, 0], [5, 1, 0], [20, 0, 0]], faces: [[0, 1, 2], [3, 4, 5]] });
  const topology = analyzeMesh(mesh);
  assert.equal(topology.connectedComponents.length, 3);
  assert.deepEqual(topology.isolatedVertexIds, [mesh.vertexIds[6]]);
});

test('face, edge, and vertex deletion cleans topology safely', () => {
  const plane = createPlaneMesh();
  const faceRemoved = removeFace(plane, plane.faceIds[0]);
  assert.equal(faceRemoved.faces.length, 0); assert.equal(faceRemoved.vertices.length, 4);
  const edgeRemoved = removeEdge(plane, plane.edges[0].id);
  assert.equal(edgeRemoved.faces.length, 0); assert.equal(edgeRemoved.edges?.length, 3);
  const vertexRemoved = removeVertex(plane, plane.vertexIds[0]);
  assert.equal(vertexRemoved.vertices.length, 3); assert.equal(vertexRemoved.faces.length, 0); validateMesh(vertexRemoved);
  assert.equal(removeOrphanedGeometry(faceRemoved).vertices.length, 4); // Loose edges remain valid geometry after face deletion.
});

test('deleting an interior manifold edge dissolves its two faces', () => {
  const cube = createCubeMesh();
  const edge = cube.edges.find(item => item.faceIds.length === 2);
  assert.ok(edge);
  const result = removeEdge(cube, edge.id);
  validateMesh(result);
  assert.equal(result.faces.length, 5);
  assert.equal(result.edges.some(item => item.id === edge.id), false);
});

test('deleting a non-manifold edge is rejected without mutating the source', () => {
  const mesh = rebuildTopology({
    vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1]],
    faces: [[0, 1, 2], [1, 0, 3], [0, 1, 4]],
  });
  const edge = mesh.edges.find(item => item.faceIds.length === 3);
  assert.ok(edge);
  const before = JSON.stringify(mesh);
  assert.throws(() => removeEdge(mesh, edge.id), /non-manifold/);
  assert.equal(JSON.stringify(mesh), before);
});

test('merge, subdivision, and existing face modeling operations change real topology', () => {
  const plane = createPlaneMesh();
  const merged = mergeVertices(plane, plane.vertexIds[0], plane.vertexIds[1]);
  assert.equal(merged.vertices.length, 3); assert.equal(merged.faces.length, 0);
  const subdivided = subdivideMesh(createCubeMesh()); validateMesh(subdivided);
  assert.equal(subdivided.faces.length, 24); assert.ok(subdivided.vertices.length > 8);
  const baseCube = createCubeMesh();
  const extruded = extrudeFace(baseCube, 1, 0.75); validateMesh(extruded);
  assert.equal(extruded.vertices.length, 12); assert.equal(extruded.faces.length, 10);
  const originalNormal = faceNormal(baseCube, 1);
  const capNormal = faceNormal(extruded, extruded.faces.length - 1);
  assert.ok(originalNormal[0] * capNormal[0] + originalNormal[1] * capNormal[1] + originalNormal[2] * capNormal[2] > 0.99,
    'extrusion cap must preserve the source face outward winding');
  const inset = insetFace(createCubeMesh(), 1, 0.2); validateMesh(inset);
  assert.equal(inset.vertices.length, 12); assert.equal(inset.faces.length, 10);
  const beveled = bevelFace(createCubeMesh(), 0, 0.15, 0.1); validateMesh(beveled);
  assert.ok(beveled.vertices.length > 8); assert.ok(beveled.faces.length > 6);
});

test('invalid operations fail without mutating source geometry', () => {
  const cube = createCubeMesh(), original = JSON.stringify(cube);
  assert.throws(() => extrudeFace(cube, 99, 1)); assert.throws(() => insetFace(cube, 0, 1));
  assert.throws(() => addEdge(cube, cube.vertexIds[0], 999));
  assert.equal(JSON.stringify(cube), original);
});


test('vertex merge remaps both index orders and preserves unrelated edges', () => {
  let source = rebuildTopology({
    vertices: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]],
    faces: [],
  });
  source = addEdge(source, source.vertexIds[0], source.vertexIds[1]).mesh;
  source = addEdge(source, source.vertexIds[2], source.vertexIds[3]).mesh;
  const forward = mergeVertices(source, source.vertexIds[0], source.vertexIds[2]);
  assert.equal(forward.vertices.length, 3);
  assert.equal(forward.edges?.length, 2);
  assert.ok(forward.edges?.some(edge => edge.vertexIds.includes(source.vertexIds[0]) && edge.vertexIds.includes(source.vertexIds[3])));

  const reverse = mergeVertices(source, source.vertexIds[3], source.vertexIds[1]);
  assert.equal(reverse.vertices.length, 3);
  assert.ok(reverse.vertexIds.includes(source.vertexIds[3]));
  validateMesh(reverse);
});

test('legacy meshes receive stable IDs before topology mutation', () => {
  const legacy = { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [] };
  const normalized = rebuildTopology(legacy);
  const added = addVertex(legacy, [2, 0, 0]);
  assert.equal(added.mesh.vertices.length, 4);
  assert.ok(added.mesh.vertexIds.includes(added.vertexId));
  validateMesh(added.mesh);
});


test('legacy meshes are normalized by every public mutation path', () => {
  const legacy = { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]] };
  const normalized = rebuildTopology(legacy);
  assert.equal(removeFace(legacy, normalized.faceIds[0]).faces.length, 0);
  assert.equal(removeVertex(legacy, normalized.vertexIds[0]).vertices.length, 2);
  const moved = updateVertexPosition(legacy, normalized.vertexIds[0], [0, 0, 1]);
  assert.deepEqual(moved.vertices[0], [0, 0, 1]);
  assert.equal(removeOrphanedGeometry(legacy).vertices.length, 3);
  validateMesh(extrudeFace(legacy, 0, 0.25));
  validateMesh(insetFace(legacy, 0, 0.15));
  validateMesh(bevelFace(legacy, 0, 0.1, 0.05));
});

test('stable IDs must be positive and globally unique', () => {
  const mesh = createPlaneMesh();
  assert.throws(() => validateMesh({ ...mesh, vertexIds: [-1, 2, 3, 4] }));
  assert.throws(() => validateMesh({ ...mesh, faceIds: [mesh.vertexIds[0]] }));
});
