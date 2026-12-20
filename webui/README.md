# Upstream UI Bridge

This directory is a direct copy of upstream `quiver/src` UI files, with a kwiver bridge layer.

Current migration status: the bridge is not finished. Some graph semantics still exist in both upstream-style JS objects and MoonBit runtime state. The highest-priority task is to remove that duplication and leave JS with render/interaction-transient state only.

Runtime autoload now targets the fixed release artifact at `webui/_build/js/release/build/runtime/runtime.js`.
Build it with `moon build --release --target-dir webui/_build`.

## What Is Patched

- `quiver.mjs` routes `tikz-cd` / `fletcher` / `html` export through kwiver (`runtime` runtime).
- `quiver.mjs` routes `tikz-cd` import through kwiver (`import_text_auto_json` in runtime).
- `kwiver_bridge.mjs` is the bridge module that talks to MoonBit build output.
- command protocol is sourced from runtime via `ffi_runtime_command_protocol()`.
- bridge calls use `ffi_runtime_session_dispatch_command_json` as the command entrypoint.

Do not treat the current JS graph ownership as final architecture. New work should reduce JS graph-state responsibility, not expand it.
