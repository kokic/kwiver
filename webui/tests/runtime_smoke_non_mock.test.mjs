import assert from "node:assert/strict";

const TEST_TIMEOUT_MS = 5000;

function defaultSettings() {
  return {
    get(key) {
      return key === "quiver.renderer" ? "canvas" : undefined;
    },
  };
}

async function loadBridgeModule() {
  return import(`../kwiver_bridge.mjs?runtime-smoke-non-mock=${Date.now()}`);
}

async function testRuntimeLoadsWithoutMock(bridge) {
  const {
    kwiver_bridge_ready,
    kwiver_bridge_status,
    kwiver_bridge_test_reset,
    kwiver_bridge_test_set_autoload,
  } = bridge;

  kwiver_bridge_test_reset();
  kwiver_bridge_test_set_autoload(true);

  const ready = await kwiver_bridge_ready(TEST_TIMEOUT_MS);
  const status = kwiver_bridge_status();
  assert.equal(ready, true, `runtime bridge unavailable: ${JSON.stringify(status)}`);
  assert.equal(status.available, true);
  assert.match(status.command_protocol, /.+/);
}

function addedId(envelope) {
  assert.equal(envelope?.ok, true);
  const id = Number(envelope.result.id);
  assert.ok(Number.isInteger(id));
  return id;
}

function addConnectedVertices(bridge) {
  const { kwiver_bridge_add_vertex_json, kwiver_bridge_add_edge_json } = bridge;
  const sourceId = addedId(kwiver_bridge_add_vertex_json("A", 0, 0));
  const targetId = addedId(kwiver_bridge_add_vertex_json("B", 1, 0));
  const edgeId = addedId(kwiver_bridge_add_edge_json(sourceId, targetId, "f"));
  return { sourceId, targetId, edgeId };
}

function testMutationExportImportRoundtrip(bridge) {
  const {
    kwiver_bridge_add_edge_json,
    kwiver_bridge_cell_records_for_ids,
    kwiver_bridge_export_payload,
    kwiver_bridge_import_payload_json,
    kwiver_bridge_patch_edge_options_json,
    kwiver_bridge_reset,
    kwiver_bridge_snapshot,
  } = bridge;

  assert.equal(kwiver_bridge_reset()?.ok, true);
  const { sourceId, targetId, edgeId } = addConnectedVertices(bridge);
  const loopId = addedId(kwiver_bridge_add_edge_json(sourceId, sourceId, "l"));
  const patch = kwiver_bridge_patch_edge_options_json(edgeId, { level: 4 });
  assert.equal(patch?.ok, true);

  const payload = kwiver_bridge_export_payload();
  assert.equal(kwiver_bridge_reset()?.ok, true);
  const imported = kwiver_bridge_import_payload_json(payload);
  assert.match(imported?.payload, /.+/);

  const snapshot = kwiver_bridge_snapshot();
  assert.deepEqual(new Set(snapshot.cell_ids), new Set([sourceId, targetId, edgeId, loopId]));
  const cells = kwiver_bridge_cell_records_for_ids(snapshot.cell_ids, undefined, snapshot);
  const lifted = cells.find((cell) => cell.kind === "edge" && cell.label === "f");
  const loop = cells.find((cell) => cell.kind === "edge" && cell.label === "l");
  assert.equal(Number(lifted?.level), 1, "roundtrip after: expected structural edge level");
  assert.equal(Number(lifted?.options?.level), 4, "roundtrip after: expected lifted option level");
  assert.equal(loop?.options?.shape, "arc", "roundtrip after: expected loop arc shape");
}

function testTikzImportPath(bridge) {
  const {
    kwiver_bridge_export,
    kwiver_bridge_import_tikz_result,
    kwiver_bridge_reset,
    kwiver_bridge_selection_summary,
  } = bridge;

  assert.equal(kwiver_bridge_reset()?.ok, true);

  const tikzText = [
    "\\begin{tikzcd}\n",
    "A \\arrow[r, \"f\"] & B\n",
    "\\end{tikzcd}",
  ].join("");

  const imported = kwiver_bridge_import_tikz_result(tikzText, defaultSettings());
  assert.equal(imported?.ok, true);
  assert.match(imported.payload, /.+/);
  const ids = kwiver_bridge_selection_summary().all_cell_ids;
  assert.notEqual(ids.length, 0, "tikz import: expected imported state");

  const exported = kwiver_bridge_export("tikz-cd", defaultSettings(), {}, {});
  assert.ok(exported.data.includes("\\begin{tikzcd}"));
}

function testTikzImportFailFastPath(bridge) {
  const {
    kwiver_bridge_export_payload,
    kwiver_bridge_import_tikz_result,
    kwiver_bridge_reset,
    kwiver_bridge_selection_summary,
  } = bridge;

  assert.equal(kwiver_bridge_reset()?.ok, true);

  const invalidTikz = [
    "\\begin{tikzcd}\n",
    "A & B\n",
    "\\arrow[Rightarrow, scaling nfold=unknown, from=1-1, to=1-2]\n",
    "\\end{tikzcd}",
  ].join("");

  const imported = kwiver_bridge_import_tikz_result(invalidTikz, defaultSettings());
  assert.equal(imported?.ok, false);
  assert.equal(typeof imported.payload, "string");
  assert.equal(imported.payload, kwiver_bridge_export_payload());
  assert.deepEqual(kwiver_bridge_selection_summary().all_cell_ids, []);
}

function testQueryAndSelectionPaths(bridge) {
  const {
    kwiver_bridge_export_selection,
    kwiver_bridge_paste_selection_json,
    kwiver_bridge_preview_reconnect_plan,
    kwiver_bridge_reset,
    kwiver_bridge_selection_panel_state,
    kwiver_bridge_selection_summary,
    kwiver_bridge_selection_toolbar_state,
    kwiver_bridge_set_selection,
    kwiver_bridge_snapshot,
    kwiver_bridge_suggest_edge_options,
  } = bridge;

  assert.equal(kwiver_bridge_reset()?.ok, true);
  const { sourceId, targetId, edgeId } = addConnectedVertices(bridge);
  const snapshot = kwiver_bridge_snapshot();
  const target = snapshot.dependencies.find((entry) => entry.cell_id === targetId);
  const edge = snapshot.dependencies.find((entry) => entry.cell_id === edgeId);
  assert.ok(
    target.dependencies.some((link) => link.cell_id === edgeId && link.role === "target"),
    "query_selection dependencies: expected connecting edge",
  );
  assert.ok(
    edge.reverse_dependencies.some((link) => link.cell_id === sourceId && link.role === "source"),
    "query_selection edge dependencies: expected source role",
  );
  assert.ok(
    edge.reverse_dependencies.some((link) => link.cell_id === targetId && link.role === "target"),
    "query_selection edge dependencies: expected target role",
  );

  const runtimeEdge = snapshot.edges.find((record) => record.id === edgeId);
  assert.equal(runtimeEdge.source_projection.kind, "vertex");
  assert.equal(runtimeEdge.target_projection.kind, "vertex");

  const originalIds = new Set([sourceId, targetId, edgeId]);
  const summary = kwiver_bridge_selection_summary([sourceId]);
  assert.deepEqual(new Set(summary.connected_component_ids), originalIds);
  assert.ok(summary.transitive_dependency_ids.includes(sourceId));
  assert.ok(summary.transitive_dependency_ids.includes(edgeId));
  assert.equal(kwiver_bridge_selection_panel_state([edgeId]).label, "f");
  assert.equal(kwiver_bridge_selection_toolbar_state([sourceId]).can_expand_connected, true);

  const preview = kwiver_bridge_preview_reconnect_plan(edgeId, targetId, sourceId);
  assert.equal(preview.edge_id, edgeId);
  assert.ok(
    preview.edges.some((record) => Number(record.id) === edgeId),
    "query_selection preview_reconnect_plan: expected root edge record",
  );

  const suggested = kwiver_bridge_suggest_edge_options(sourceId, targetId);
  assert.equal(suggested.label_alignment, "right");
  assert.equal(suggested.offset, -3);

  assert.equal(kwiver_bridge_set_selection([sourceId, edgeId])?.ok, true);
  const payload = kwiver_bridge_export_selection();
  const pasted = kwiver_bridge_paste_selection_json(payload, 10, 10, 10);
  assert.equal(pasted?.ok, true);
  const importedIds = pasted.result.imported_ids;
  assert.ok(importedIds.length > 0, "query_selection paste: expected imported ids");
  assert.ok(
    importedIds.every((id) => !originalIds.has(id)),
    "query_selection paste: expected no id collision",
  );

  const allIds = new Set(kwiver_bridge_selection_summary().all_cell_ids);
  assert.ok([...originalIds, ...importedIds].every((id) => allIds.has(id)));
}

async function run() {
  const bridge = await loadBridgeModule();
  const { kwiver_bridge_test_reset, kwiver_bridge_test_set_autoload } = bridge;

  const testCases = [
    ["runtime non-mock: bridge loads runtime artifact", () => testRuntimeLoadsWithoutMock(bridge)],
    ["runtime non-mock: mutation/export/import payload roundtrip", () => testMutationExportImportRoundtrip(bridge)],
    ["runtime non-mock: tikz import command path", () => testTikzImportPath(bridge)],
    ["runtime non-mock: tikz import fail-fast path", () => testTikzImportFailFastPath(bridge)],
    ["runtime non-mock: query and selection command paths", () => testQueryAndSelectionPaths(bridge)],
  ];

  let passed = 0;
  let failed = 0;

  for (const [name, fn] of testCases) {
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
    throw new Error(`runtime non-mock smoke failed: ${failed}/${testCases.length}`);
  }
  console.log(`runtime non-mock smoke passed: ${passed}/${testCases.length}`);
}

await run();
