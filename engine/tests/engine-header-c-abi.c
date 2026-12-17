#include "triomesh/engine.h"

int main(void) {
    triomesh_engine_info info = {0u, 0u};
    triomesh_engine_handle *engine = 0;
    uint64_t object_id = 0u;

    if (triomesh_engine_get_info(&info) != TRIOMESH_STATUS_OK) {
        return 1;
    }
    if (triomesh_engine_create(&engine) != TRIOMESH_STATUS_OK || engine == 0) {
        return 2;
    }
    if (triomesh_engine_add_primitive(engine, TRIOMESH_PRIMITIVE_CUBE, "C ABI Cube", &object_id) != TRIOMESH_STATUS_OK) {
        triomesh_engine_destroy(engine);
        return 3;
    }

    triomesh_engine_destroy(engine);
    return info.abi_version == TRIOMESH_ENGINE_ABI_VERSION && object_id != 0u ? 0 : 4;
}
