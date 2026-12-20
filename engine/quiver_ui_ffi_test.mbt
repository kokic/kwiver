///|
test "ui ffi adapter add_edge canonicalises self-loop shape to arc" {
  let adapter = @engine.ffi_adapter_new()
  let vertex_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)
  ignore(@engine.ffi_adapter_add_edge(adapter, vertex_id, vertex_id, label="l"))

  let snapshot = @engine.ffi_adapter_snapshot(adapter)
  inspect(snapshot.edges.length(), content="1")

  let edge = snapshot.edges[0]
  inspect(edge.source_id, content="1")
  inspect(edge.target_id, content="1")
  inspect(edge.options.shape, content="arc")
}

///|
test "ui ffi adapter suggests edge options from committed graph semantics" {
  let adapter = @engine.ffi_adapter_new()
  let source_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)
  let target_id = @engine.ffi_adapter_add_vertex(adapter, "B", 1, 0)
  let edge_id = @engine.ffi_adapter_add_edge(adapter, source_id, target_id, label="f")

  match @engine.ffi_adapter_suggest_edge_options(adapter, source_id, target_id) {
    Some(options) => {
      inspect(options.label_alignment is @engine.LabelAlignment::Right, content="true")
      inspect(options.offset, content="-3")
      inspect(options.curve, content="0")
      inspect(options.level, content="1")
      inspect(options.shorten.source, content="0")
      inspect(options.shorten.target, content="0")
    }
    None => abort("expected suggested edge options for parallel edge")
  }

  match @engine.ffi_adapter_suggest_edge_options(adapter, edge_id, target_id) {
    Some(options) => {
      inspect(options.level, content="2")
      inspect(options.shorten.source, content="20")
      inspect(options.shorten.target, content="0")
    }
    None => abort("expected suggested edge options for higher edge")
  }
}

///|
test "ui ffi adapter export tikz json wrapper includes metadata contract" {
  let adapter = @engine.ffi_adapter_new()
  let source_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)
  let target_id = @engine.ffi_adapter_add_vertex(adapter, "B", 1, 0)
  ignore(
    @engine.ffi_adapter_add_edge(
      adapter,
      source_id,
      target_id,
      label="f",
      options=@engine.EdgeOptions::at_level(1).with_shorten(10, 0),
    ),
  )

  let exported_json = @engine.ffi_adapter_export_tikz_cd_json(adapter)
  guard! @json.parse(exported_json) is {
    "data": String(data),
    "metadata": {
      "tikz_incompatibilities": [],
      "dependencies": { "quiver": { "shortened arrows": _, .. }, .. },
      ..
    },
    ..
  }
  inspect(data.contains("\\begin{tikzcd}"), content="true")
  inspect(data.contains("\\arrow["), content="true")
}

///|
test "ui ffi adapter add remove flush json wrappers carry payload" {
  let adapter = @engine.ffi_adapter_new()

  let add_vertex_json = @engine.ffi_adapter_add_vertex_json(
    adapter, "{\"label\":\"A\",\"x\":0,\"y\":0}",
  )
  guard! @json.parse(add_vertex_json) is { "id": 1, "payload": String(vertex), .. }
  inspect(vertex, content=@engine.ffi_adapter_export_base64(adapter))

  let target_id = @engine.ffi_adapter_add_vertex(adapter, "B", 1, 0)
  inspect(target_id, content="2")

  let add_edge_json = @engine.ffi_adapter_add_edge_json(
    adapter, "{\"source_id\":1,\"target_id\":2,\"label\":\"f\"}",
  )
  guard! @json.parse(add_edge_json) is { "id": 3, "payload": String(edge), .. }
  inspect(edge, content=@engine.ffi_adapter_export_base64(adapter))

  let remove_json = @engine.ffi_adapter_remove_json(
    adapter, "{\"cell_id\":1,\"when\":9}",
  )
  guard! @json.parse(remove_json) is {
    "removed_ids": [1, 3] | [3, 1],
    "payload": String(removed),
    ..
  }
  inspect(removed, content=@engine.ffi_adapter_export_base64(adapter))

  let flush_json = @engine.ffi_adapter_flush_json(adapter, "{\"when\":9}")
  guard! @json.parse(flush_json) is { "payload": String(flushed), .. }
  inspect(flushed, content=@engine.ffi_adapter_export_base64(adapter))
  debug_inspect(@engine.ffi_adapter_all_cell_ids(adapter), content="[2]")
}

///|
test "ui ffi adapter set_cell_label_json returns updated payload or rejects missing id" {
  let adapter = @engine.ffi_adapter_new()
  let source_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)

  let set_label_json = @engine.ffi_adapter_set_cell_label_json(
    adapter,
    ["{\"cell_id\":", source_id.to_string(), ",\"label\":\"A-json\"}"].join(""),
  )
  guard! @json.parse(set_label_json) is { "ok": true, "payload": String(updated), .. }
  inspect(updated, content=@engine.ffi_adapter_export_base64(adapter))
  let quiver = @engine.Quiver::import_base64_v0(updated)
  inspect(find_vertex_by_label(quiver, "A-json") is Some(_), content="true")

  let missing_result_json = @engine.ffi_adapter_set_cell_label_json(
    adapter, "{\"cell_id\":999,\"label\":\"missing\"}",
  )
  guard! @json.parse(missing_result_json) is { "ok": false, "payload": String(unchanged), .. }
  inspect(unchanged, content=updated)
}

///|
test "ui ffi adapter import tikz reports typed error and preserves state on failure" {
  let adapter = @engine.ffi_adapter_new()
  ignore(@engine.ffi_adapter_add_vertex(adapter, "Seed", 0, 0))
  let before_payload = @engine.ffi_adapter_export_base64(adapter)

  let invalid = ["\\begin{tikzcd}\n", "A \\arrow[\"f\"] & B\n", "\\end{tikzcd}"].join(
    "",
  )

  let imported = @engine.ffi_adapter_import_tikz_cd(adapter, invalid)
  inspect(imported.ok, content="false")
  inspect(imported.payload == before_payload, content="true")
  inspect(imported.error is Some(_), content="true")
  match imported.error {
    Some(error) => {
      inspect(error.kind, content="reference")
      inspect(error.message.contains("missing target"), content="true")
    }
    None => abort("expected import error")
  }
  inspect(@engine.ffi_adapter_export_base64(adapter) == before_payload, content="true")
  debug_inspect(@engine.ffi_adapter_all_cell_ids(adapter), content="[1]")
}

///|
test "ui ffi adapter import and paste json wrappers expose plain contracts" {
  let source = @engine.ffi_adapter_new()
  let left_id = @engine.ffi_adapter_add_vertex(source, "L", 2, 3)
  let right_id = @engine.ffi_adapter_add_vertex(source, "R", 4, 3)
  let edge_id = @engine.ffi_adapter_add_edge(source, left_id, right_id, label="g")
  let selection_payload = @engine.ffi_adapter_export_base64_selection(source, [edge_id])

  let target = @engine.ffi_adapter_new()
  let tikz = @engine.ffi_adapter_export_tikz_cd(source).data
  let imported_json = @engine.ffi_adapter_import_text_auto_json(target, tikz)
  guard! @json.parse(imported_json) is {
    "payload": String(imported), "embed": false, "renderer": Null, "macro_url": Null, ..
  }
  inspect(imported, content=@engine.ffi_adapter_export_base64(target))
  debug_inspect(@engine.ffi_adapter_all_cell_ids(target), content="[1, 2, 3]")

  let target_paste = @engine.ffi_adapter_new()
  ignore(@engine.ffi_adapter_add_vertex(target_paste, "Existing", 0, 0))
  let pasted_json = @engine.ffi_adapter_paste_base64_selection_json(
    target_paste,
    selection_payload,
    10,
    20,
    start_id=1,
  )
  guard! @json.parse(pasted_json) is {
    "payload": String(pasted),
    "imported_ids": [2, 3, 4],
    "id_remap": [{ "old_id": 1, "new_id": 2, .. }, _, _],
    ..
  }
  inspect(pasted, content=@engine.ffi_adapter_export_base64(target_paste))
}

///|
test "ui ffi adapter applies mutation batch and reports per-op results" {
  let adapter = @engine.ffi_adapter_new()
  let source_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)
  let target_id = @engine.ffi_adapter_add_vertex(adapter, "B", 2, 0)
  let edge_id = @engine.ffi_adapter_add_edge(adapter, source_id, target_id, label="f")

  let batch = @engine.QuiverUiMutationBatch::new(
    [
      @engine.QuiverUiSetLabelPatch::new(source_id, "A2"),
      @engine.QuiverUiSetLabelPatch::new(999, "missing"),
    ],
    [
      @engine.QuiverUiSetLabelColourPatch::new(edge_id, @engine.Colour::new(120, 100, 25, 1.0)),
      @engine.QuiverUiSetLabelColourPatch::new(999, @engine.Colour::new(0, 0, 0, 1.0)),
    ],
    [
      @engine.QuiverUiMoveVertexPatch::new(source_id, 5, 7),
      @engine.QuiverUiMoveVertexPatch::new(999, 1, 1),
    ],
    [
      @engine.QuiverUiSetEdgeOptionsPatch::new(
        edge_id,
        @engine.EdgeOptions::at_level(9)
        .with_curve(-2)
        .with_style_head("epi")
        .with_colour(@engine.Colour::new(0, 100, 50, 1.0)),
      ),
      @engine.QuiverUiSetEdgeOptionsPatch::new(999, @engine.EdgeOptions::at_level(1)),
    ],
    [
      @engine.QuiverUiReconnectEdgePatch::new(edge_id, target_id, source_id),
      @engine.QuiverUiReconnectEdgePatch::new(999, source_id, target_id),
    ],
  )

  let result = @engine.ffi_adapter_apply_mutation_batch(adapter, batch)
  debug_inspect(result.label_results, content="[true, false]")
  debug_inspect(result.label_colour_results, content="[true, false]")
  debug_inspect(result.vertex_position_results, content="[true, false]")
  debug_inspect(result.edge_option_results, content="[true, false]")
  debug_inspect(result.edge_connection_results, content="[true, false]")
  inspect(result.payload == @engine.ffi_adapter_export_base64(adapter), content="true")

  let quiver = @engine.Quiver::import_base64_v0(result.payload)
  guard! find_vertex_by_label(quiver, "A2") is Some(vertex)
  inspect(vertex.cell.id == source_id, content="true")
  // Base64 canonical export normalises positions by top-left offset.
  inspect(vertex.x, content="3")
  inspect(vertex.y, content="7")
  guard! find_edge(quiver, edge_id) is Some(edge)
  inspect(edge.cell.label_colour.h, content="120")
  inspect(edge.source == target_id, content="true")
  inspect(edge.target == source_id, content="true")
  inspect(edge.options.curve, content="-2")
  inspect(edge.options.style.head.name, content="epi")
  inspect(edge.options.level, content="1")
  inspect(edge.options.colour.h, content="0")
}

///|
test "ui ffi adapter apply_mutation_batch_json supports plain json batch input" {
  let adapter = @engine.ffi_adapter_new()
  let source_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)
  let target_id = @engine.ffi_adapter_add_vertex(adapter, "B", 2, 0)
  let edge_id = @engine.ffi_adapter_add_edge(adapter, source_id, target_id, label="f")

  inspect(source_id, content="1")
  inspect(target_id, content="2")
  inspect(edge_id, content="3")

  let batch_json = [
    "{", "\"labels\":[{\"cell_id\":1,\"label\":\"A-json\"}],", "\"label_colours\":[{\"cell_id\":3,\"label_colour\":{\"h\":120,\"s\":100,\"l\":25,\"a\":1}}],",
    "\"vertex_positions\":[{\"vertex_id\":1,\"x\":5,\"y\":7}],", "\"edge_options\":[{\"edge_id\":3,\"options\":{",
    "\"label_alignment\":\"left\",", "\"label_position\":50,", "\"offset\":0,", "\"curve\":-2,",
    "\"radius\":3,", "\"angle\":0,", "\"shorten_source\":0,", "\"shorten_target\":0,",
    "\"level\":1,", "\"shape\":\"bezier\",", "\"colour\":{\"h\":0,\"s\":100,\"l\":50,\"a\":1},",
    "\"edge_alignment_source\":true,", "\"edge_alignment_target\":true,", "\"style\":{",
    "\"name\":\"arrow\",", "\"tail\":{\"name\":\"none\",\"side\":\"\"},", "\"body\":{\"name\":\"barred\",\"side\":\"\"},",
    "\"head\":{\"name\":\"epi\",\"side\":\"\"}", "}}}],", "\"edge_connections\":[{\"edge_id\":3,\"source_id\":2,\"target_id\":1}]",
    "}",
  ].join("")

  let result_json = @engine.ffi_adapter_apply_mutation_batch_json(adapter, batch_json)
  guard @json.parse(result_json) is {
    "label_results": [true],
    "label_colour_results": [true],
    "vertex_position_results": [true],
    "edge_option_results": [true],
    "edge_connection_results": [true],
    "payload": String(payload),
    ..
  } else { abort("unexpected mutation batch result: \{result_json}") }
  inspect(payload, content=@engine.ffi_adapter_export_base64(adapter))
  let quiver = @engine.Quiver::import_base64_v0(payload)
  guard! find_vertex_by_label(quiver, "A-json") is Some(vertex)
  inspect(vertex.cell.id == source_id, content="true")
  inspect(vertex.x, content="3")
  inspect(vertex.y, content="7")
  guard! find_edge(quiver, edge_id) is Some(edge)
  inspect(edge.cell.label_colour.h, content="120")
  inspect(edge.source == target_id, content="true")
  inspect(edge.target == source_id, content="true")
  inspect(edge.options.curve, content="-2")
  inspect(edge.options.style.body.name, content="barred")
  inspect(edge.options.style.head.name, content="epi")
}

///|
test "ui ffi adapter mutation APIs return false for invalid ids" {
  let adapter = @engine.ffi_adapter_new()
  let vertex_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)

  inspect(@engine.ffi_adapter_set_cell_label(adapter, 999, "x"), content="false")
  inspect(
    @engine.ffi_adapter_set_cell_label_colour(adapter, 999, @engine.Colour::black()),
    content="false",
  )
  inspect(@engine.ffi_adapter_move_vertex(adapter, 999, 1, 1), content="false")
  inspect(
    @engine.ffi_adapter_set_edge_options(adapter, vertex_id, @engine.EdgeOptions::at_level(1)),
    content="false",
  )
  inspect(
    @engine.ffi_adapter_set_edge_label_alignment(adapter, vertex_id, "left"),
    content="false",
  )
  inspect(
    @engine.ffi_adapter_set_edge_label_position(adapter, vertex_id, 50),
    content="false",
  )
  inspect(@engine.ffi_adapter_set_edge_offset(adapter, vertex_id, 1), content="false")
  inspect(@engine.ffi_adapter_set_edge_curve(adapter, vertex_id, 1), content="false")
  inspect(
    @engine.ffi_adapter_set_edge_shorten(adapter, vertex_id, 1, 1),
    content="false",
  )
  inspect(
    @engine.ffi_adapter_reconnect_edge(adapter, vertex_id, vertex_id, vertex_id),
    content="false",
  )
  debug_inspect(@engine.ffi_adapter_all_cell_ids(adapter), content="[1]")
}

///|
test "ui ffi adapter preserves structural edge level while allowing option level overrides" {
  let adapter = @engine.ffi_adapter_new()
  let source_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)
  let target_id = @engine.ffi_adapter_add_vertex(adapter, "B", 1, 0)
  let edge_id = @engine.ffi_adapter_add_edge(adapter, source_id, target_id, label="f")

  inspect(
    @engine.ffi_adapter_set_edge_options(
      adapter,
      edge_id,
      @engine.EdgeOptions::at_level(4).with_curve(2),
    ),
    content="true",
  )
  inspect(@engine.ffi_adapter_set_edge_offset(adapter, edge_id, 3), content="true")
  inspect(@engine.ffi_adapter_set_edge_label_alignment(adapter, edge_id, "right"), content="true")
  inspect(@engine.ffi_adapter_set_edge_label_position(adapter, edge_id, 80), content="true")
  inspect(@engine.ffi_adapter_set_edge_shorten(adapter, edge_id, 6, 4), content="true")

  let snapshot = @engine.ffi_adapter_snapshot(adapter)
  inspect(snapshot.edges.length(), content="1")
  let edge = snapshot.edges[0]
  inspect(edge.level, content="1")
  inspect(edge.options.level, content="4")
  inspect(edge.options.curve, content="2")
  inspect(edge.options.offset, content="3")
  inspect(edge.options.label_alignment, content="right")
  inspect(edge.options.label_position, content="80")
  inspect(edge.options.shorten_source, content="6")
  inspect(edge.options.shorten_target, content="4")
}

///|
test "ui ffi adapter snapshot_json returns stable plain json shape" {
  let adapter = @engine.ffi_adapter_new()
  let source_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)
  let target_id = @engine.ffi_adapter_add_vertex(adapter, "B", 1, 0)
  let options = @engine.EdgeOptions::at_level(1)
    .with_label_alignment_right()
    .with_style_head("epi")
    .with_style_body("barred")
    .with_colour(@engine.Colour::new(120, 100, 25, 1.0))
  ignore(
    @engine.ffi_adapter_add_edge(
      adapter,
      source_id,
      target_id,
      label="f",
      options~,
      label_colour=@engine.Colour::new(240, 100, 50, 1.0),
    ),
  )

  let snapshot = @json.parse(@engine.ffi_adapter_snapshot_json(adapter))
  guard snapshot is {
    "payload": String(payload),
    "cell_ids": [1, 2, 3],
    "vertices": [{ "label": "A", .. }, _],
    "edges": [edge],
    "dependencies": [source, _, arrow],
    ..
  } else { abort("unexpected snapshot: \{snapshot.stringify()}") }
  inspect(payload, content=@engine.ffi_adapter_export_base64(adapter))
  guard edge is {
    "source_id": 1,
    "target_id": 2,
    "label": "f",
    "source_projection": { "kind": "vertex", "has_vertex_endpoint": false, .. },
    "options": {
      "label_alignment": "right",
      "style": {
        "name": "arrow",
        "body": { "name": "barred", .. },
        "head": { "name": "epi", .. },
        ..
      },
      ..
    },
    ..
  } else { abort("unexpected edge: \{edge.stringify()}") }
  guard source is {
    "dependencies": [{ "cell_id": 3, "role": "source", .. }],
    ..
  } else { abort("unexpected source dependencies: \{source.stringify()}") }
  guard arrow is {
    "reverse_dependencies": [
      { "cell_id": 1, "role": "source", .. },
      { "cell_id": 2, "role": "target", .. },
    ],
    ..
  } else { abort("unexpected edge dependencies: \{arrow.stringify()}") }
}
