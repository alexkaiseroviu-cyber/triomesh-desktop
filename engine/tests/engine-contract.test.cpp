#ifdef NDEBUG
#undef NDEBUG
#endif

#include "triomesh/engine.h"

#include <cassert>
#include <cstdint>
#include <iostream>
#include <string>
#include <thread>
#include <vector>

int main() {
    triomesh_engine_info info{};
    assert(triomesh_engine_get_info(&info) == TRIOMESH_STATUS_OK);
    assert(info.abi_version == TRIOMESH_ENGINE_ABI_VERSION);
    assert(info.project_format_version == TRIOMESH_PROJECT_FORMAT_VERSION);
    assert(triomesh_engine_get_info(nullptr) == TRIOMESH_STATUS_INVALID_ARGUMENT);

    triomesh_engine_handle *engine = nullptr;
    assert(triomesh_engine_create(&engine) == TRIOMESH_STATUS_OK);
    assert(engine != nullptr);
    assert(triomesh_engine_create(nullptr) == TRIOMESH_STATUS_INVALID_ARGUMENT);

    uint64_t count = 99;
    assert(triomesh_engine_get_object_count(engine, &count) == TRIOMESH_STATUS_OK);
    assert(count == 0);

    uint64_t id = 0;
    assert(triomesh_engine_add_primitive(engine, TRIOMESH_PRIMITIVE_CUBE, "Cube", &id) == TRIOMESH_STATUS_OK);
    assert(id == 1);

    triomesh_mesh_info mesh{};
    assert(triomesh_engine_get_mesh_info(engine, id, &mesh) == TRIOMESH_STATUS_OK);
    assert(mesh.object_id == id);
    assert(mesh.primitive_type == TRIOMESH_PRIMITIVE_CUBE);
    assert(mesh.vertex_count == 24);
    assert(mesh.face_count == 12);

    assert(triomesh_engine_add_primitive(engine, TRIOMESH_PRIMITIVE_CUBE, "", &id) == TRIOMESH_STATUS_INVALID_ARGUMENT);
    assert(id == 0);
    assert(triomesh_engine_add_primitive(engine, static_cast<triomesh_primitive_type>(999), "invalid", &id) == TRIOMESH_STATUS_INVALID_ARGUMENT);
    assert(triomesh_engine_get_mesh_info(engine, 999, &mesh) == TRIOMESH_STATUS_NOT_FOUND);
    assert(triomesh_engine_remove_object(engine, 999) == TRIOMESH_STATUS_NOT_FOUND);
    assert(triomesh_engine_remove_object(engine, 0) == TRIOMESH_STATUS_INVALID_ARGUMENT);

    assert(triomesh_engine_add_primitive(engine, TRIOMESH_PRIMITIVE_CUBE, "Second", &id) == TRIOMESH_STATUS_OK);
    assert(id == 2);
    assert(triomesh_engine_remove_object(engine, 1) == TRIOMESH_STATUS_OK);
    assert(triomesh_engine_remove_object(engine, 1) == TRIOMESH_STATUS_NOT_FOUND);

    std::vector<std::thread> workers;
    std::vector<uint64_t> ids(8, 0);
    workers.reserve(ids.size());
    for (size_t i = 0; i < ids.size(); ++i) {
        workers.emplace_back([engine, &ids, i] {
            const std::string name = "Concurrent-" + std::to_string(i);
            assert(triomesh_engine_add_primitive(engine, TRIOMESH_PRIMITIVE_CUBE, name.c_str(), &ids[i]) == TRIOMESH_STATUS_OK);
        });
    }
    for (auto &worker : workers) {
        worker.join();
    }

    for (size_t i = 0; i < ids.size(); ++i) {
        assert(ids[i] != 0);
        for (size_t j = i + 1; j < ids.size(); ++j) {
            assert(ids[i] != ids[j]);
        }
    }

    assert(triomesh_engine_get_object_count(engine, &count) == TRIOMESH_STATUS_OK);
    assert(count == 9);
    triomesh_engine_destroy(engine);

    std::cout << "TRIOMESH engine contract tests passed\n";
    return 0;
}
