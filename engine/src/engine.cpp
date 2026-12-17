#include "triomesh/engine.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <limits>
#include <mutex>
#include <string>
#include <vector>

struct triomesh_engine_handle {
    struct Object {
        uint64_t id = 0;
        triomesh_primitive_type primitive = TRIOMESH_PRIMITIVE_CUBE;
        std::string name;
        std::vector<triomesh_vertex> vertices;
        std::vector<uint32_t> indices;
    };

    std::mutex mutex;
    std::vector<Object> objects;
    uint64_t next_object_id = 1;
};

namespace {

constexpr uint32_t kSphereLatitudeRows = 16;
constexpr uint32_t kSphereLongitudeColumns = 24;
constexpr uint32_t kConeSegments = 32;

constexpr float kCubeHalfExtent = 0.8f;
constexpr float kSphereRadius = 0.9f;
constexpr float kConeRadius = 0.9f;
constexpr float kConeHeight = 1.8f;

constexpr size_t kMaximumNameLength = 255;
constexpr double kPi = 3.14159265358979323846;

struct FaceCorner {
    float x, y, z;
    float nx, ny, nz;
};

void push_quad(std::vector<triomesh_vertex> &vertices,
               std::vector<uint32_t> &indices,
               const FaceCorner corners[4]) {
    const uint32_t base = static_cast<uint32_t>(vertices.size());
    for (int i = 0; i < 4; ++i) {
        vertices.push_back({corners[i].x, corners[i].y, corners[i].z,
                            corners[i].nx, corners[i].ny, corners[i].nz});
    }
    indices.insert(indices.end(), {base, base + 1, base + 2, base, base + 2, base + 3});
}

void make_cube(std::vector<triomesh_vertex> &vertices, std::vector<uint32_t> &indices) {
    const float h = kCubeHalfExtent;

    const FaceCorner faces[6][4] = {
        {{-h, -h,  h,  0, 0,  1}, { h, -h,  h,  0, 0,  1}, { h,  h,  h,  0, 0,  1}, {-h,  h,  h,  0, 0,  1}},
        {{ h, -h, -h,  0, 0, -1}, {-h, -h, -h,  0, 0, -1}, {-h,  h, -h,  0, 0, -1}, { h,  h, -h,  0, 0, -1}},
        {{ h, -h,  h,  1, 0,  0}, { h, -h, -h,  1, 0,  0}, { h,  h, -h,  1, 0,  0}, { h,  h,  h,  1, 0,  0}},
        {{-h, -h, -h, -1, 0,  0}, {-h, -h,  h, -1, 0,  0}, {-h,  h,  h, -1, 0,  0}, {-h,  h, -h, -1, 0,  0}},
        {{-h,  h,  h,  0, 1,  0}, { h,  h,  h,  0, 1,  0}, { h,  h, -h,  0, 1,  0}, {-h,  h, -h,  0, 1,  0}},
        {{-h, -h, -h,  0, -1, 0}, { h, -h, -h,  0, -1, 0}, { h, -h,  h,  0, -1, 0}, {-h, -h,  h,  0, -1, 0}},
    };

    vertices.reserve(24);
    indices.reserve(36);
    for (const auto &face : faces) {
        push_quad(vertices, indices, face);
    }
}

void make_sphere(std::vector<triomesh_vertex> &vertices, std::vector<uint32_t> &indices) {
    const uint32_t rows = kSphereLatitudeRows;
    const uint32_t cols = kSphereLongitudeColumns;

    vertices.clear();
    indices.clear();
    vertices.reserve(2 + (rows - 1) * cols);
    indices.reserve(2 * (rows - 1) * cols * 3);

    const auto ring_vertex_index = [cols, rows](uint32_t row, uint32_t column) {
        return 1u + (row - 1u) * cols + (column % cols);
    };

    vertices.push_back({0.0f, kSphereRadius, 0.0f, 0.0f, 1.0f, 0.0f});
    for (uint32_t row = 1; row < rows; ++row) {
        const float phi = static_cast<float>(kPi) * static_cast<float>(row) / static_cast<float>(rows);
        const float sy = std::cos(phi);
        const float sr = std::sin(phi);
        for (uint32_t column = 0; column < cols; ++column) {
            const float theta = 2.0f * static_cast<float>(kPi) * static_cast<float>(column) / static_cast<float>(cols);
            const float x = kSphereRadius * sr * std::cos(theta);
            const float z = kSphereRadius * sr * std::sin(theta);
            vertices.push_back({x, kSphereRadius * sy, z, x / kSphereRadius, sy, z / kSphereRadius});
        }
    }
    vertices.push_back({0.0f, -kSphereRadius, 0.0f, 0.0f, -1.0f, 0.0f});

    for (uint32_t column = 0; column < cols; ++column) {
        indices.insert(indices.end(),
                       {0u, ring_vertex_index(1, column), ring_vertex_index(1, column + 1)});
    }
    for (uint32_t row = 1; row < rows - 1; ++row) {
        for (uint32_t column = 0; column < cols; ++column) {
            const uint32_t a = ring_vertex_index(row, column);
            const uint32_t b = ring_vertex_index(row, column + 1);
            const uint32_t c = ring_vertex_index(row + 1, column + 1);
            const uint32_t d = ring_vertex_index(row + 1, column);
            indices.insert(indices.end(), {a, d, c, a, c, b});
        }
    }
    for (uint32_t column = 0; column < cols; ++column) {
        indices.insert(indices.end(),
                       {static_cast<uint32_t>(vertices.size() - 1),
                        ring_vertex_index(rows - 1, column),
                        ring_vertex_index(rows - 1, column + 1)});
    }
}

void make_cone(std::vector<triomesh_vertex> &vertices, std::vector<uint32_t> &indices) {
    const uint32_t segments = kConeSegments;
    const float r = kConeRadius;
    const float half_height = kConeHeight / 2.0f;
    const float slope = std::sqrt(kConeHeight * kConeHeight + r * r);
    const float side_nx_scale = kConeHeight / slope;
    const float side_ny = r / slope;

    vertices.clear();
    indices.clear();
    vertices.reserve(2 + 2 * segments);
    indices.reserve(2 * segments * 3);

    const uint32_t apex_index = 0;
    const uint32_t side_ring_base = 1;
    const uint32_t cap_ring_base = 1 + segments;
    const uint32_t cap_center_index = 1 + 2 * segments;

    vertices.push_back({0.0f, half_height, 0.0f, 0.0f, 1.0f, 0.0f});
    for (uint32_t i = 0; i < segments; ++i) {
        const float theta = 2.0f * static_cast<float>(kPi) * static_cast<float>(i) / static_cast<float>(segments);
        const float c = std::cos(theta);
        const float s = std::sin(theta);
        vertices.push_back({r * c, -half_height, r * s, side_nx_scale * c, side_ny, side_nx_scale * s});
    }
    for (uint32_t i = 0; i < segments; ++i) {
        const float theta = 2.0f * static_cast<float>(kPi) * static_cast<float>(i) / static_cast<float>(segments);
        const float c = std::cos(theta);
        const float s = std::sin(theta);
        vertices.push_back({r * c, -half_height, r * s, 0.0f, -1.0f, 0.0f});
    }
    vertices.push_back({0.0f, -half_height, 0.0f, 0.0f, -1.0f, 0.0f});

    for (uint32_t i = 0; i < segments; ++i) {
        const uint32_t next = (i + 1) % segments;
        indices.insert(indices.end(),
                       {apex_index, side_ring_base + i, side_ring_base + next});
    }
    for (uint32_t i = 0; i < segments; ++i) {
        const uint32_t next = (i + 1) % segments;
        indices.insert(indices.end(),
                       {cap_center_index, cap_ring_base + next, cap_ring_base + i});
    }
}

bool validate_buffers(const std::vector<triomesh_vertex> &vertices,
                      const std::vector<uint32_t> &indices) {
    if (vertices.empty() || indices.empty() || indices.size() % 3 != 0) {
        return false;
    }
    const uint32_t vertex_count = static_cast<uint32_t>(vertices.size());
    for (const triomesh_vertex &vertex : vertices) {
        if (!std::isfinite(vertex.x) || !std::isfinite(vertex.y) || !std::isfinite(vertex.z) ||
            !std::isfinite(vertex.nx) || !std::isfinite(vertex.ny) || !std::isfinite(vertex.nz)) {
            return false;
        }
        const float length = std::sqrt(vertex.nx * vertex.nx + vertex.ny * vertex.ny + vertex.nz * vertex.nz);
        if (!(length > 0.0f)) {
            return false;
        }
    }
    for (const uint32_t index : indices) {
        if (index >= vertex_count) {
            return false;
        }
    }
    return true;
}

triomesh_engine_handle::Object *find_object(triomesh_engine_handle *engine, uint64_t id) noexcept {
    const auto it = std::find_if(engine->objects.begin(), engine->objects.end(),
                                 [id](const triomesh_engine_handle::Object &object) {
                                     return object.id == id;
                                 });
    return it == engine->objects.end() ? nullptr : &*it;
}

}  // namespace

extern "C" {

triomesh_status triomesh_engine_get_info(triomesh_engine_info *out_info) {
    if (!out_info) {
        return TRIOMESH_STATUS_INVALID_ARGUMENT;
    }
    out_info->abi_version = TRIOMESH_ENGINE_ABI_VERSION;
    out_info->project_format_version = TRIOMESH_PROJECT_FORMAT_VERSION;
    return TRIOMESH_STATUS_OK;
}

triomesh_status triomesh_engine_create(triomesh_engine_handle **out_engine) {
    if (!out_engine) {
        return TRIOMESH_STATUS_INVALID_ARGUMENT;
    }
    *out_engine = nullptr;
    try {
        *out_engine = new triomesh_engine_handle();
        return TRIOMESH_STATUS_OK;
    } catch (...) {
        return TRIOMESH_STATUS_INTERNAL_ERROR;
    }
}

void triomesh_engine_destroy(triomesh_engine_handle *engine) {
    delete engine;
}

triomesh_status triomesh_engine_add_primitive(triomesh_engine_handle *engine,
                                              triomesh_primitive_type primitive,
                                              const char *name,
                                              uint64_t *out_object_id) {
    if (!engine || !name || !out_object_id) {
        return TRIOMESH_STATUS_INVALID_ARGUMENT;
    }
    *out_object_id = 0;

    try {
        const std::string object_name(name);
        if (object_name.empty() || object_name.size() > kMaximumNameLength) {
            return TRIOMESH_STATUS_INVALID_ARGUMENT;
        }

        triomesh_engine_handle::Object object;
        object.id = 0;
        object.primitive = primitive;
        object.name = object_name;
        switch (primitive) {
            case TRIOMESH_PRIMITIVE_CUBE:
                make_cube(object.vertices, object.indices);
                break;
            case TRIOMESH_PRIMITIVE_SPHERE:
                make_sphere(object.vertices, object.indices);
                break;
            case TRIOMESH_PRIMITIVE_CONE:
                make_cone(object.vertices, object.indices);
                break;
            default:
                return TRIOMESH_STATUS_INVALID_ARGUMENT;
        }
        if (!validate_buffers(object.vertices, object.indices)) {
            return TRIOMESH_STATUS_INTERNAL_ERROR;
        }

        std::lock_guard<std::mutex> lock(engine->mutex);
        if (engine->next_object_id == std::numeric_limits<uint64_t>::max()) {
            return TRIOMESH_STATUS_INTERNAL_ERROR;
        }
        object.id = engine->next_object_id;
        engine->objects.push_back(std::move(object));
        *out_object_id = engine->next_object_id;
        ++engine->next_object_id;
        return TRIOMESH_STATUS_OK;
    } catch (...) {
        return TRIOMESH_STATUS_INTERNAL_ERROR;
    }
}

triomesh_status triomesh_engine_remove_object(triomesh_engine_handle *engine, uint64_t id) {
    if (!engine || id == 0) {
        return TRIOMESH_STATUS_INVALID_ARGUMENT;
    }
    try {
        std::lock_guard<std::mutex> lock(engine->mutex);
        const auto it = std::find_if(engine->objects.begin(), engine->objects.end(),
                                     [id](const triomesh_engine_handle::Object &object) {
                                         return object.id == id;
                                     });
        if (it == engine->objects.end()) {
            return TRIOMESH_STATUS_NOT_FOUND;
        }
        engine->objects.erase(it);
        return TRIOMESH_STATUS_OK;
    } catch (...) {
        return TRIOMESH_STATUS_INTERNAL_ERROR;
    }
}

triomesh_status triomesh_engine_get_mesh_info(triomesh_engine_handle *engine, uint64_t id,
                                              triomesh_mesh_info *out_info) {
    if (!engine || id == 0 || !out_info) {
        return TRIOMESH_STATUS_INVALID_ARGUMENT;
    }
    try {
        std::lock_guard<std::mutex> lock(engine->mutex);
        const triomesh_engine_handle::Object *object = find_object(engine, id);
        if (!object) {
            return TRIOMESH_STATUS_NOT_FOUND;
        }
        out_info->object_id = object->id;
        out_info->primitive_type = static_cast<uint32_t>(object->primitive);
        out_info->vertex_count = static_cast<uint32_t>(object->vertices.size());
        out_info->face_count = static_cast<uint32_t>(object->indices.size()) / 3u;
        return TRIOMESH_STATUS_OK;
    } catch (...) {
        return TRIOMESH_STATUS_INTERNAL_ERROR;
    }
}

triomesh_status triomesh_engine_get_object_count(triomesh_engine_handle *engine, uint64_t *out_count) {
    if (!engine || !out_count) {
        return TRIOMESH_STATUS_INVALID_ARGUMENT;
    }
    try {
        std::lock_guard<std::mutex> lock(engine->mutex);
        *out_count = static_cast<uint64_t>(engine->objects.size());
        return TRIOMESH_STATUS_OK;
    } catch (...) {
        return TRIOMESH_STATUS_INTERNAL_ERROR;
    }
}

triomesh_status triomesh_engine_get_mesh_buffers(triomesh_engine_handle *engine, uint64_t id,
                                                 triomesh_mesh_buffers *out_buffers) {
    if (!engine || id == 0 || !out_buffers) {
        return TRIOMESH_STATUS_INVALID_ARGUMENT;
    }
    out_buffers->vertices = nullptr;
    out_buffers->indices = nullptr;
    out_buffers->vertex_count = 0;
    out_buffers->index_count = 0;

    try {
        std::vector<triomesh_vertex> vertices_copy;
        std::vector<uint32_t> indices_copy;
        {
            std::lock_guard<std::mutex> lock(engine->mutex);
            const triomesh_engine_handle::Object *object = find_object(engine, id);
            if (!object) {
                return TRIOMESH_STATUS_NOT_FOUND;
            }
            vertices_copy = object->vertices;
            indices_copy = object->indices;
        }

        if (!validate_buffers(vertices_copy, indices_copy)) {
            return TRIOMESH_STATUS_INTERNAL_ERROR;
        }

        const size_t vertex_bytes = vertices_copy.size() * sizeof(triomesh_vertex);
        const size_t index_bytes = indices_copy.size() * sizeof(uint32_t);
        triomesh_vertex *vertices = static_cast<triomesh_vertex *>(std::malloc(vertex_bytes));
        if (!vertices) {
            return TRIOMESH_STATUS_INTERNAL_ERROR;
        }
        uint32_t *indices = static_cast<uint32_t *>(std::malloc(index_bytes));
        if (!indices) {
            std::free(vertices);
            return TRIOMESH_STATUS_INTERNAL_ERROR;
        }

        std::copy(vertices_copy.begin(), vertices_copy.end(), vertices);
        std::copy(indices_copy.begin(), indices_copy.end(), indices);

        out_buffers->vertices = vertices;
        out_buffers->indices = indices;
        out_buffers->vertex_count = static_cast<uint32_t>(vertices_copy.size());
        out_buffers->index_count = static_cast<uint32_t>(indices_copy.size());
        return TRIOMESH_STATUS_OK;
    } catch (...) {
        return TRIOMESH_STATUS_INTERNAL_ERROR;
    }
}

namespace {

triomesh_status copy_primitive_buffers(triomesh_primitive_type primitive,
                                       triomesh_mesh_buffers *out_buffers) {
    try {
        std::vector<triomesh_vertex> vertices;
        std::vector<uint32_t> indices;
        switch (primitive) {
            case TRIOMESH_PRIMITIVE_CUBE:
                make_cube(vertices, indices);
                break;
            case TRIOMESH_PRIMITIVE_SPHERE:
                make_sphere(vertices, indices);
                break;
            case TRIOMESH_PRIMITIVE_CONE:
                make_cone(vertices, indices);
                break;
            default:
                return TRIOMESH_STATUS_INVALID_ARGUMENT;
        }
        if (!validate_buffers(vertices, indices)) {
            return TRIOMESH_STATUS_INTERNAL_ERROR;
        }

        const size_t vertex_bytes = vertices.size() * sizeof(triomesh_vertex);
        const size_t index_bytes = indices.size() * sizeof(uint32_t);
        triomesh_vertex *vertex_data = static_cast<triomesh_vertex *>(std::malloc(vertex_bytes));
        if (!vertex_data) {
            return TRIOMESH_STATUS_INTERNAL_ERROR;
        }
        uint32_t *index_data = static_cast<uint32_t *>(std::malloc(index_bytes));
        if (!index_data) {
            std::free(vertex_data);
            return TRIOMESH_STATUS_INTERNAL_ERROR;
        }
        std::copy(vertices.begin(), vertices.end(), vertex_data);
        std::copy(indices.begin(), indices.end(), index_data);

        out_buffers->vertices = vertex_data;
        out_buffers->indices = index_data;
        out_buffers->vertex_count = static_cast<uint32_t>(vertices.size());
        out_buffers->index_count = static_cast<uint32_t>(indices.size());
        return TRIOMESH_STATUS_OK;
    } catch (...) {
        return TRIOMESH_STATUS_INTERNAL_ERROR;
    }
}

}  // namespace

triomesh_status triomesh_engine_get_primitive_buffers(triomesh_engine_handle *engine,
                                                      triomesh_primitive_type primitive,
                                                      triomesh_mesh_buffers *out_buffers) {
    if (!engine || !out_buffers) {
        return TRIOMESH_STATUS_INVALID_ARGUMENT;
    }
    out_buffers->vertices = nullptr;
    out_buffers->indices = nullptr;
    out_buffers->vertex_count = 0;
    out_buffers->index_count = 0;
    return copy_primitive_buffers(primitive, out_buffers);
}

void triomesh_engine_release_mesh_buffers(triomesh_mesh_buffers *buffers) {
    if (!buffers) {
        return;
    }
    std::free(buffers->vertices);
    std::free(buffers->indices);
    buffers->vertices = nullptr;
    buffers->indices = nullptr;
    buffers->vertex_count = 0;
    buffers->index_count = 0;
}

}  // extern "C"
