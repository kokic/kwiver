import assert from "node:assert/strict";
import { ffi_runtime_share_url } from "../_build/js/release/build/runtime/runtime.js";
import {
  kwiver_bridge_cell_records_for_ids,
  kwiver_bridge_export,
  kwiver_bridge_import_payload_json,
  kwiver_bridge_move_vertex_json,
  kwiver_bridge_preview_reconnect_plan,
  kwiver_bridge_reverse_edge_json,
  kwiver_bridge_ready,
  kwiver_bridge_selection_panel_state,
  kwiver_bridge_selection_summary,
  kwiver_bridge_selection_toolbar_state,
  kwiver_bridge_suggest_edge_options,
  kwiver_bridge_set_edge_curve_json,
  kwiver_bridge_set_label_colour_json,
  kwiver_bridge_snapshot,
  kwiver_bridge_status,
  kwiver_bridge_test_install_mock_api,
  kwiver_bridge_test_reset,
  kwiver_bridge_test_set_autoload,
} from "../kwiver_bridge.mjs";

const COMMAND_PROTOCOL = "kwiver.command.v1";

function installMock(responder, exports = {}) {
  const installed = kwiver_bridge_test_install_mock_api({
    ffi_runtime_session_new() {
      return { session: "mock" };
    },
    ffi_runtime_command_protocol() {
      return COMMAND_PROTOCOL;
    },
    ffi_runtime_session_dispatch_command_json(_session, rawCommand) {
      return JSON.stringify(responder(JSON.parse(rawCommand)));
    },
    ...exports,
  });
  assert.equal(installed, true);
}

async function testUnavailableWhenAutoloadDisabled() {
  const ready = await kwiver_bridge_ready(0);
  const status = kwiver_bridge_status();

  assert.equal(ready, false);
  assert.equal(status.available, false);
  assert.equal(status.command_protocol, COMMAND_PROTOCOL);
}

function testRejectsMissingProtocol() {
  installMock(() => ({
    ok: true,
    result: { ok: true, payload: '{"ok":true}' },
    after: { payload: '{"ok":true}' },
  }));
  assert.equal(kwiver_bridge_import_payload_json('{"cells":[]}'), null);
}

function testRejectsProtocolMismatch() {
  installMock(() => ({
    ok: true,
    protocol: "kwiver.command.v2",
    result: { ok: true, payload: '{"ok":true}' },
    after: { payload: '{"ok":true}' },
  }));
  assert.equal(kwiver_bridge_import_payload_json('{"cells":[]}'), null);
}

function testInteractionWrappersDispatchRuntimeCommands() {
  const commands = [];
  installMock(({ action, input }) => {
    commands.push([action, input]);
    const after = { selection: [1, 2] };
    return { ok: true, protocol: COMMAND_PROTOCOL, result: { ok: true, ...after }, after };
  });

  function assertSelectionEnvelope(envelope) {
    assert.equal(envelope?.ok, true);
    assert.deepEqual(envelope.result?.selection ?? envelope.after?.selection, [1, 2]);
  }

  const colour = { h: 10, s: 20, l: 30, a: 1 };
  assertSelectionEnvelope(kwiver_bridge_move_vertex_json(1, 7, 8, "ui.test.move"));
  assertSelectionEnvelope(kwiver_bridge_set_label_colour_json(1, colour, "ui.test.label_colour"));
  assertSelectionEnvelope(kwiver_bridge_set_edge_curve_json(2, -4, "ui.test.edge.curve"));
  assertSelectionEnvelope(kwiver_bridge_reverse_edge_json(2, "ui.test.edge.reverse"));
  assert.deepEqual(commands, [
    ["move_vertex_json", { vertex_id: 1, x: 7, y: 8 }],
    ["set_label_colour_json", { cell_id: 1, label_colour: colour }],
    ["set_edge_curve_json", { edge_id: 2, curve: -4 }],
    ["reverse_edge_json", { edge_id: 2 }],
  ]);
}

function testRenderWrappersDispatchRuntimeCommands() {
  const results = {
    render_fletcher: "\\fletcher{}",
    render_html_embed: "<iframe></iframe>",
  };
  installMock(({ action }) => ({ ok: true, protocol: COMMAND_PROTOCOL, result: results[action] }));
  const settings = new Map([["quiver.renderer", "canvas"]]);
  const options = { macro_url: "https://example.com/macros.tex" };
  const previousWindow = globalThis.window;
  globalThis.window = { location: { href: "https://q.uiver.app/editor?x=1#hash" } };
  try {
    const fletcherExported = kwiver_bridge_export("fletcher", settings, options, {});
    assert.equal(fletcherExported?.data, "\\fletcher{}");

    const htmlExported = kwiver_bridge_export("html", settings, options, {});
    assert.equal(htmlExported?.data, "<iframe></iframe>");
  } finally {
    globalThis.window = previousWindow;
  }
}

function testExportBase64UsesRuntimePayload() {
  installMock(({ action }) => ({
    ok: action === "export_payload",
    protocol: COMMAND_PROTOCOL,
    result: "payload-123",
    after: { payload: "payload-123" },
  }), { ffi_runtime_share_url });

  const previousWindow = globalThis.window;
  globalThis.window = { location: { href: "https://q.uiver.app/#seed" } };
  try {
    const exported = kwiver_bridge_export(
      "base64",
      new Map([["quiver.renderer", "typst"]]),
      { macro_url: "https://example.com/macros.tex" },
      {},
    );
    assert.equal(
      exported?.data,
      "https://q.uiver.app/#r=typst&q=payload-123&macro_url=https%3A%2F%2Fexample.com%2Fmacros.tex",
    );
  } finally {
    globalThis.window = previousWindow;
  }
}

function testQueryWrappersRejectMalformedResults() {
  const results = {
    snapshot_json: {
      payload: "payload",
      cell_ids: [1, "x"],
      vertices: [],
      edges: [],
      dependencies: [],
    },
    selection_summary_json: {
      roots: [1],
      all_cell_ids: [1],
      connected_component_ids: [2, {}],
      transitive_dependency_ids: [4, "bad"],
      transitive_dependency_ids_excluding_roots: [5],
      transitive_reverse_dependency_ids: [6],
    },
    selection_panel_state_json: {
      selection_size: 1,
      has_selection: true,
      has_selected_edges: true,
      has_selected_nonloop_edges: true,
      has_selected_loop_edges: false,
      label: "f",
      label_colour: { h: "bad" },
      edge_angle: 0,
      label_alignment: "right",
      label_position: 80,
      offset: 11,
      curve: -3,
      radius: null,
      angle: null,
      length: { source: 6, target: "bad" },
      level: 1,
      edge_type: "arrow",
      edge_colour: { h: 120, s: 100, l: 25, a: 1 },
      tail_type: "top-hook",
      body_type: "solid",
      head_type: "bottom-harpoon",
      all_edges_are_arrows: true,
      corners: 0,
      inverse_corners: 0,
      endpoint_positioning_source_visible: false,
      endpoint_positioning_source_checked: true,
      endpoint_positioning_target_visible: true,
      endpoint_positioning_target_checked: false,
    },
    selection_toolbar_state_json: {
      all_cells_count: 3,
      selected_count: 1,
      has_selection: true,
      has_any_cells: "bad",
      has_vertices: true,
      can_select_all: true,
      can_expand_connected: true,
      can_deselect_all: true,
      can_delete: true,
      can_transform: true,
    },
  };
  installMock(({ action }) => ({
    ok: true,
    protocol: COMMAND_PROTOCOL,
    result: results[action] ?? [],
  }));

  assert.equal(kwiver_bridge_snapshot("ui.test.bad.snapshot"), null);
  assert.equal(kwiver_bridge_cell_records_for_ids([1], "ui.test.bad.cell_records"), null);
  assert.equal(kwiver_bridge_selection_summary([1], "ui.test.bad.selection_summary"), null);
  assert.equal(kwiver_bridge_selection_panel_state([3], "ui.test.bad.selection_panel_state"), null);
  assert.equal(kwiver_bridge_selection_toolbar_state([1], "ui.test.bad.selection_toolbar_state"), null);
  assert.equal(kwiver_bridge_preview_reconnect_plan(3, 2, 1, "ui.test.bad.preview_reconnect_plan"), null);
  assert.equal(kwiver_bridge_suggest_edge_options(1, 2, "left", "ui.test.bad.suggest_edge_options"), null);
}

const TEST_CASES = [
  ["bridge smoke: unavailable when autoload is disabled and no mock is installed", testUnavailableWhenAutoloadDisabled],
  ["bridge smoke: import payload rejects response without protocol", testRejectsMissingProtocol],
  ["bridge smoke: import payload rejects response with protocol mismatch", testRejectsProtocolMismatch],
  ["bridge smoke: bridge-backed interaction wrappers return bridged results", testInteractionWrappersDispatchRuntimeCommands],
  ["bridge smoke: snapshot and selection adapters reject malformed runtime results", testQueryWrappersRejectMalformedResults],
  ["bridge smoke: runtime render wrappers return rendered output", testRenderWrappersDispatchRuntimeCommands],
  ["bridge smoke: base64 export uses bridged payload in share URL", testExportBase64UsesRuntimePayload],
];

async function runSmokeTests() {
  let passed = 0;
  let failed = 0;
  for (const [name, fn] of TEST_CASES) {
    kwiver_bridge_test_set_autoload(false);
    kwiver_bridge_test_reset();
    try {
      await fn();
      passed += 1;
      console.log("ok:", name);
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.stack ?? error.message : String(error);
      console.error("not ok:", name);
      console.error(message);
    }
  }
  kwiver_bridge_test_reset();
  kwiver_bridge_test_set_autoload(true);

  if (failed > 0) {
    throw new Error(`kwiver bridge smoke failed: ${failed}/${TEST_CASES.length}`);
  }
  console.log(`kwiver bridge smoke passed: ${passed}/${TEST_CASES.length}`);
}

await runSmokeTests();
