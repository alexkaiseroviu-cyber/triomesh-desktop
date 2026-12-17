#ifndef TRIOMESH_ENGINE_H
#define TRIOMESH_ENGINE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define TRIOMESH_ENGINE_ABI_VERSION 2u
#define TRIOMESH_PROJECT_FORMAT_VERSION 1u

typedef struct triomesh_engine_handle triomesh_engine_handle;

typedef enum triomesh_status {
    TRIOMESH_STATUS_OK = 0,
    TRIOMESH_STATUS_INVALID_ARGUMENT = 1,
    TRIOMESH_STATUS_UNSUPPORTED_VERSION = 2,
    TRIOMESH_STATUS_INTERNAL_ERROR = 3,
    TRIOMESH_STATUS_NOT_FOUND = 4
} triomesh_status;

typedef enum triomesh_primitive_type {
    TRIOMESH_PRIMITIVE_CUBE = 1,
    TRIOMESH_PRIMITIVE_SPHERE = 2,
    TRIOMESH_PRIMITIVE_CONE = 3
} triomesh_primitive_type;

typedef struct triomesh_engine_info {
    uint32_t abi_version;
    uint32_t project_format_version;
} triomesh_engine_info;

typedef struct triomesh_mesh_info {
    uint64_t object_id;
    uint32_t primitive_type;
    uint32_t vertex_count;
    uint32_t face_count;
} triomesh_mesh_info;

/*
 * Interleaved render vertex: position + normal, 6 floats, no padding.
 * Positions and normals are finite; normals are unit length.
 */
typedef struct triomesh_vertex {
    float x;
    float y;
    float z;
    float nx;
    float ny;
    float nz;
} triomesh_vertex;

/*
 * Validated mesh snapshot. The engine allocates vertices/indices; the caller
 * owns them after a successful get and must release them exactly once with
 * triomesh_engine_release_mesh_buffers. Never free them directly and never
 * mutate them.
 */
typedef struct triomesh_mesh_buffers {
    triomesh_vertex *vertices;
    uint32_t *indices;
    uint32_t vertex_count;
    uint32_t index_count;
} triomesh_mesh_buffers;

/* Engine operations synchronize internally. Never destroy a handle while in use. */
triomesh_status triomesh_engine_get_info(triomesh_engine_info *out_info);
triomesh_status triomesh_engine_create(triomesh_engine_handle **out_engine);
void triomesh_engine_destroy(triomesh_engine_handle *engine);
triomesh_status triomesh_engine_add_primitive(
    triomesh_engine_handle *engine,
    triomesh_primitive_type primitive,
    const char *name,
    uint64_t *out_object_id
);
triomesh_status triomesh_engine_remove_object(
    triomesh_engine_handle *engine,
    uint64_t object_id
);
triomesh_status triomesh_engine_get_mesh_info(
    triomesh_engine_handle *engine,
    uint64_t object_id,
    triomesh_mesh_info *out_info
);
triomesh_status triomesh_engine_get_object_count(
    triomesh_engine_handle *engine,
    uint64_t *out_count
);
triomesh_status triomesh_engine_get_mesh_buffers(
    triomesh_engine_handle *engine,
    uint64_t object_id,
    triomesh_mesh_buffers *out_buffers
);
triomesh_status triomesh_engine_get_primitive_buffers(
    triomesh_engine_handle *engine,
    triomesh_primitive_type primitive,
    triomesh_mesh_buffers *out_buffers
);
void triomesh_engine_release_mesh_buffers(triomesh_mesh_buffers *buffers);

#ifdef __cplusplus
}
#endif

#endif
