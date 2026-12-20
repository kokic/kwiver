///|

///|
fn test_json_get(root : Map[String, Json], key : String) -> Json {
  match root.get(key) {
    Some(value) => value
    None => abort("missing json key")
  }
}

///|
test "ui ffi adapter wraps update/import/export calls" {
  let adapter = @engine.ffi_adapter_new()
  let source_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)
  let target_id = @engine.ffi_adapter_add_vertex(adapter, "B", 1, 0)
  let edge_id = @engine.ffi_adapter_add_edge(adapter, source_id, target_id, label="f")

  inspect(edge_id, content="3")
  debug_inspect(@engine.ffi_adapter_all_cell_ids(adapter), content="[1, 2, 3]")

  let payload = @engine.ffi_adapter_export_base64(adapter)
  let imported = @engine.ffi_adapter_new()
  ignore(@engine.ffi_adapter_import_base64(imported, payload))

  debug_inspect(@engine.ffi_adapter_all_cell_ids(imported), content="[1, 2, 3]")

  let tikz = @engine.ffi_adapter_export_tikz_cd(imported).data
  inspect(tikz.contains("\\begin{tikzcd}"), content="true")
  inspect(tikz.contains("\\arrow["), content="true")
}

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
  let root : Map[String, Json] = @json.from_json(@json.parse(exported_json))
  let data : String = @json.from_json(test_json_get(root, "data"))
  inspect(data.contains("\\begin{tikzcd}"), content="true")
  inspect(data.contains("\\arrow["), content="true")

  let metadata : Map[String, Json] = @json.from_json(
    test_json_get(root, "metadata"),
  )
  let incompatibilities : Array[String] = @json.from_json(
    test_json_get(metadata, "tikz_incompatibilities"),
  )
  debug_inspect(incompatibilities, content="[]")

  let dependencies : Map[String, Json] = @json.from_json(
    test_json_get(metadata, "dependencies"),
  )
  match dependencies.get("quiver") {
    Some(raw_reasons) => {
      let reasons : Map[String, Json] = @json.from_json(raw_reasons)
      inspect(reasons.get("shortened arrows") is Some(_), content="true")
    }
    None => abort("expected quiver dependency")
  }
}

///|
test "ui ffi adapter selection paste returns deterministic remap and payload" {
  let source = @engine.ffi_adapter_new()
  let left_id = @engine.ffi_adapter_add_vertex(source, "L", 2, 3)
  let right_id = @engine.ffi_adapter_add_vertex(source, "R", 4, 3)
  let edge_id = @engine.ffi_adapter_add_edge(source, left_id, right_id, label="g")
  let selection_payload = @engine.ffi_adapter_export_base64_selection(source, [edge_id])

  let target = @engine.ffi_adapter_new()
  ignore(@engine.ffi_adapter_add_vertex(target, "Existing", 0, 0))

  let pasted = @engine.ffi_adapter_paste_base64_selection(
    target,
    selection_payload,
    10,
    20,
    start_id=1,
  )

  debug_inspect(pasted.imported_ids, content="[2, 3, 4]")
  debug_inspect(@engine.ffi_adapter_all_cell_ids(target), content="[1, 2, 3, 4]")
  inspect(pasted.id_remap.length(), content="3")
  inspect(pasted.id_remap[0].old_id, content="1")
  inspect(pasted.id_remap[0].new_id, content="2")
  inspect(pasted.id_remap[2].old_id, content="3")
  inspect(pasted.id_remap[2].new_id, content="4")
  inspect(pasted.payload != "", content="true")
}

///|
test "ui ffi adapter add remove flush json wrappers carry payload" {
  let adapter = @engine.ffi_adapter_new()

  let add_vertex_json = @engine.ffi_adapter_add_vertex_json(
    adapter, "{\"label\":\"A\",\"x\":0,\"y\":0}",
  )
  let add_vertex_result : Map[String, Json] = @json.from_json(
    @json.parse(add_vertex_json),
  )
  let vertex_id : Int32 = @json.from_json(
    test_json_get(add_vertex_result, "id"),
  )
  let payload_after_add_vertex : String = @json.from_json(
    test_json_get(add_vertex_result, "payload"),
  )
  inspect(vertex_id, content="1")
  inspect(
    payload_after_add_vertex == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let target_id = @engine.ffi_adapter_add_vertex(adapter, "B", 1, 0)
  inspect(target_id, content="2")

  let add_edge_json = @engine.ffi_adapter_add_edge_json(
    adapter, "{\"source_id\":1,\"target_id\":2,\"label\":\"f\"}",
  )
  let add_edge_result : Map[String, Json] = @json.from_json(
    @json.parse(add_edge_json),
  )
  let edge_id : Int32 = @json.from_json(test_json_get(add_edge_result, "id"))
  let payload_after_add_edge : String = @json.from_json(
    test_json_get(add_edge_result, "payload"),
  )
  inspect(edge_id, content="3")
  inspect(
    payload_after_add_edge == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let remove_json = @engine.ffi_adapter_remove_json(
    adapter, "{\"cell_id\":1,\"when\":9}",
  )
  let remove_result : Map[String, Json] = @json.from_json(
    @json.parse(remove_json),
  )
  let removed_ids : Array[Int32] = @json.from_json(
    test_json_get(remove_result, "removed_ids"),
  )
  removed_ids.sort()
  let payload_after_remove : String = @json.from_json(
    test_json_get(remove_result, "payload"),
  )
  debug_inspect(removed_ids, content="[1, 3]")
  inspect(
    payload_after_remove == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let flush_json = @engine.ffi_adapter_flush_json(adapter, "{\"when\":9}")
  let flush_result : Map[String, Json] = @json.from_json(
    @json.parse(flush_json),
  )
  let payload_after_flush : String = @json.from_json(
    test_json_get(flush_result, "payload"),
  )
  inspect(
    payload_after_flush == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )
  debug_inspect(@engine.ffi_adapter_all_cell_ids(adapter), content="[2]")
}

///|
test "ui ffi adapter single mutation json wrappers return ok and payload" {
  let adapter = @engine.ffi_adapter_new()
  let source_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)
  let target_id = @engine.ffi_adapter_add_vertex(adapter, "B", 2, 0)
  let edge_id = @engine.ffi_adapter_add_edge(adapter, source_id, target_id, label="f")

  let set_label_json = @engine.ffi_adapter_set_cell_label_json(
    adapter,
    ["{\"cell_id\":", source_id.to_string(), ",\"label\":\"A-json\"}"].join(""),
  )
  let set_label_result : Map[String, Json] = @json.from_json(
    @json.parse(set_label_json),
  )
  let set_label_ok : Bool = @json.from_json(
    test_json_get(set_label_result, "ok"),
  )
  let payload_after_set_label : String = @json.from_json(
    test_json_get(set_label_result, "payload"),
  )
  inspect(set_label_ok, content="true")
  inspect(
    payload_after_set_label == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let set_label_colour_json = @engine.ffi_adapter_set_cell_label_colour_json(
    adapter,
    [
      "{\"cell_id\":",
      edge_id.to_string(),
      ",\"label_colour\":{\"h\":240,\"s\":100,\"l\":50,\"a\":1}}",
    ].join(""),
  )
  let set_label_colour_result : Map[String, Json] = @json.from_json(
    @json.parse(set_label_colour_json),
  )
  let set_label_colour_ok : Bool = @json.from_json(
    test_json_get(set_label_colour_result, "ok"),
  )
  let payload_after_set_label_colour : String = @json.from_json(
    test_json_get(set_label_colour_result, "payload"),
  )
  inspect(set_label_colour_ok, content="true")
  inspect(
    payload_after_set_label_colour == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let move_vertex_json = @engine.ffi_adapter_move_vertex_json(
    adapter,
    ["{\"vertex_id\":", source_id.to_string(), ",\"x\":5,\"y\":7}"].join(""),
  )
  let move_vertex_result : Map[String, Json] = @json.from_json(
    @json.parse(move_vertex_json),
  )
  let move_vertex_ok : Bool = @json.from_json(
    test_json_get(move_vertex_result, "ok"),
  )
  let payload_after_move_vertex : String = @json.from_json(
    test_json_get(move_vertex_result, "payload"),
  )
  inspect(move_vertex_ok, content="true")
  inspect(
    payload_after_move_vertex == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let set_edge_options_json = @engine.ffi_adapter_set_edge_options_json(
    adapter,
    [
      "{",
      "\"edge_id\":",
      edge_id.to_string(),
      ",",
      "\"options\":{",
      "\"label_alignment\":\"left\",",
      "\"label_position\":50,",
      "\"offset\":0,",
      "\"curve\":-2,",
      "\"radius\":0,",
      "\"angle\":0,",
      "\"shorten_source\":0,",
      "\"shorten_target\":0,",
      "\"level\":9,",
      "\"shape\":\"bezier\",",
      "\"colour\":{\"h\":0,\"s\":100,\"l\":50,\"a\":1},",
      "\"edge_alignment_source\":true,",
      "\"edge_alignment_target\":true,",
      "\"style\":{",
      "\"name\":\"arrow\",",
      "\"tail\":{\"name\":\"mono\",\"side\":\"top\"},",
      "\"body\":{\"name\":\"barred\",\"side\":\"center\"},",
      "\"head\":{\"name\":\"epi\",\"side\":\"bottom\"}",
      "}",
      "}",
      "}",
    ].join(""),
  )
  let set_edge_options_result : Map[String, Json] = @json.from_json(
    @json.parse(set_edge_options_json),
  )
  let set_edge_options_ok : Bool = @json.from_json(
    test_json_get(set_edge_options_result, "ok"),
  )
  let payload_after_set_edge_options : String = @json.from_json(
    test_json_get(set_edge_options_result, "payload"),
  )
  inspect(set_edge_options_ok, content="true")
  inspect(
    payload_after_set_edge_options == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let set_edge_label_alignment_json = @engine.ffi_adapter_set_edge_label_alignment_json(
    adapter,
    ["{\"edge_id\":", edge_id.to_string(), ",\"label_alignment\":\"right\"}"].join(
      "",
    ),
  )
  let set_edge_label_alignment_result : Map[String, Json] = @json.from_json(
    @json.parse(set_edge_label_alignment_json),
  )
  let set_edge_label_alignment_ok : Bool = @json.from_json(
    test_json_get(set_edge_label_alignment_result, "ok"),
  )
  let payload_after_set_edge_label_alignment : String = @json.from_json(
    test_json_get(set_edge_label_alignment_result, "payload"),
  )
  inspect(set_edge_label_alignment_ok, content="true")
  inspect(
    payload_after_set_edge_label_alignment == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let set_edge_label_position_json = @engine.ffi_adapter_set_edge_label_position_json(
    adapter,
    ["{\"edge_id\":", edge_id.to_string(), ",\"label_position\":80}"].join(""),
  )
  let set_edge_label_position_result : Map[String, Json] = @json.from_json(
    @json.parse(set_edge_label_position_json),
  )
  let set_edge_label_position_ok : Bool = @json.from_json(
    test_json_get(set_edge_label_position_result, "ok"),
  )
  let payload_after_set_edge_label_position : String = @json.from_json(
    test_json_get(set_edge_label_position_result, "payload"),
  )
  inspect(set_edge_label_position_ok, content="true")
  inspect(
    payload_after_set_edge_label_position == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let set_edge_offset_json = @engine.ffi_adapter_set_edge_offset_json(
    adapter,
    ["{\"edge_id\":", edge_id.to_string(), ",\"offset\":11}"].join(""),
  )
  let set_edge_offset_result : Map[String, Json] = @json.from_json(
    @json.parse(set_edge_offset_json),
  )
  let set_edge_offset_ok : Bool = @json.from_json(
    test_json_get(set_edge_offset_result, "ok"),
  )
  let payload_after_set_edge_offset : String = @json.from_json(
    test_json_get(set_edge_offset_result, "payload"),
  )
  inspect(set_edge_offset_ok, content="true")
  inspect(
    payload_after_set_edge_offset == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let set_edge_curve_json = @engine.ffi_adapter_set_edge_curve_json(
    adapter,
    ["{\"edge_id\":", edge_id.to_string(), ",\"curve\":-3}"].join(""),
  )
  let set_edge_curve_result : Map[String, Json] = @json.from_json(
    @json.parse(set_edge_curve_json),
  )
  let set_edge_curve_ok : Bool = @json.from_json(
    test_json_get(set_edge_curve_result, "ok"),
  )
  let payload_after_set_edge_curve : String = @json.from_json(
    test_json_get(set_edge_curve_result, "payload"),
  )
  inspect(set_edge_curve_ok, content="true")
  inspect(
    payload_after_set_edge_curve == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let set_edge_shorten_json = @engine.ffi_adapter_set_edge_shorten_json(
    adapter,
    [
      "{\"edge_id\":",
      edge_id.to_string(),
      ",\"shorten_source\":6,\"shorten_target\":4}",
    ].join(""),
  )
  let set_edge_shorten_result : Map[String, Json] = @json.from_json(
    @json.parse(set_edge_shorten_json),
  )
  let set_edge_shorten_ok : Bool = @json.from_json(
    test_json_get(set_edge_shorten_result, "ok"),
  )
  let payload_after_set_edge_shorten : String = @json.from_json(
    test_json_get(set_edge_shorten_result, "payload"),
  )
  inspect(set_edge_shorten_ok, content="true")
  inspect(
    payload_after_set_edge_shorten == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let reconnect_edge_json = @engine.ffi_adapter_reconnect_edge_json(
    adapter,
    [
      "{\"edge_id\":",
      edge_id.to_string(),
      ",\"source_id\":",
      target_id.to_string(),
      ",\"target_id\":",
      source_id.to_string(),
      "}",
    ].join(""),
  )
  let reconnect_edge_result : Map[String, Json] = @json.from_json(
    @json.parse(reconnect_edge_json),
  )
  let reconnect_edge_ok : Bool = @json.from_json(
    test_json_get(reconnect_edge_result, "ok"),
  )
  let payload_after_reconnect_edge : String = @json.from_json(
    test_json_get(reconnect_edge_result, "payload"),
  )
  inspect(reconnect_edge_ok, content="true")
  inspect(
    payload_after_reconnect_edge == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let missing_result_json = @engine.ffi_adapter_set_cell_label_json(
    adapter, "{\"cell_id\":999,\"label\":\"missing\"}",
  )
  let missing_result : Map[String, Json] = @json.from_json(
    @json.parse(missing_result_json),
  )
  let missing_ok : Bool = @json.from_json(test_json_get(missing_result, "ok"))
  let payload_after_missing : String = @json.from_json(
    test_json_get(missing_result, "payload"),
  )
  inspect(missing_ok, content="false")
  inspect(
    payload_after_missing == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )

  let quiver = @engine.Quiver::import_base64_v0(@engine.ffi_adapter_export_base64(adapter))
  let mut source_vertex : @engine.Vertex? = None
  let mut edge_value : @engine.Edge? = None
  for cell in quiver.all_cells() {
    match cell {
      @engine.CellData::Vertex(vertex) =>
        if vertex.cell.id == source_id {
          source_vertex = Some(vertex)
        }
      @engine.CellData::Edge(edge) =>
        if edge.cell.id == edge_id {
          edge_value = Some(edge)
        }
    }
  }

  match source_vertex {
    Some(vertex) => {
      inspect(vertex.cell.label, content="A-json")
      // Base64 canonical export normalises positions by top-left offset.
      inspect(vertex.x, content="3")
      inspect(vertex.y, content="7")
    }
    None => abort("expected updated source vertex")
  }

  match edge_value {
    Some(edge) => {
      inspect(edge.cell.label_colour.h, content="240")
      inspect(edge.source == target_id, content="true")
      inspect(edge.target == source_id, content="true")
      inspect(edge.options.offset, content="11")
      inspect(edge.options.curve, content="-3")
      inspect(edge.options.shorten.source, content="6")
      inspect(edge.options.shorten.target, content="4")
      inspect(edge.options.style.body.name, content="barred")
      inspect(edge.options.style.head.name, content="epi")
      inspect(edge.options.level, content="1")
      inspect(
        edge.options.label_alignment is @engine.LabelAlignment::Right,
        content="true",
      )
      inspect(edge.options.label_position, content="80")
    }
    None => abort("expected updated edge")
  }
}

///|
test "ui ffi adapter import tikz updates state with metadata defaults" {
  let adapter = @engine.ffi_adapter_new()
  let input = [
    "\\begin{tikzcd}\n", "A \\arrow[r, \"f\"] & B\n", "\\end{tikzcd}",
  ].join("")

  let imported = @engine.ffi_adapter_import_tikz_cd(adapter, input)
  debug_inspect(imported.macro_url, content="None")
  debug_inspect(imported.renderer, content="None")
  inspect(imported.embed, content="false")
  inspect(@engine.ffi_adapter_all_cell_ids(adapter).length(), content="3")

  let roundtrip = @engine.Quiver::import_base64_v0(imported.payload)
  inspect(roundtrip.all_cell_ids().length(), content="3")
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
test "ui ffi adapter import share text supports exported wrappers and iframe-only" {
  let source = @engine.ffi_adapter_new()
  let source_id = @engine.ffi_adapter_add_vertex(source, "A", 0, 0)
  let target_id = @engine.ffi_adapter_add_vertex(source, "B", 1, 0)
  ignore(@engine.ffi_adapter_add_edge(source, source_id, target_id, label="f"))

  let tikz_output = @engine.ffi_adapter_export_tikz_cd(source).data

  let target = @engine.ffi_adapter_new()
  let imported_tikz = @engine.ffi_adapter_import_share_text(target, tikz_output)
  debug_inspect(imported_tikz.macro_url, content="None")
  debug_inspect(imported_tikz.renderer, content="None")
  inspect(imported_tikz.embed, content="false")
  debug_inspect(@engine.ffi_adapter_all_cell_ids(target), content="[1, 2, 3]")

  let payload = @engine.ffi_adapter_export_base64(source)
  let iframe_only = [
    "<iframe src='https://q.uiver.app#r=svg&q=", payload, "&embed'></iframe>",
  ].join("")
  let imported_iframe = @engine.ffi_adapter_import_share_text(target, iframe_only)
  debug_inspect(@engine.ffi_adapter_all_cell_ids(target), content="[1, 2, 3]")
  match imported_iframe.renderer {
    Some(value) => inspect(value, content="svg")
    None => abort("expected renderer")
  }
  inspect(imported_iframe.embed, content="true")
}

///|
test "ui ffi adapter import text auto supports handwritten tikz and raw payload" {
  let adapter = @engine.ffi_adapter_new()
  let tikz = ["\\begin{tikzcd}\n", "A \\arrow[r, \"f\"] & B\n", "\\end{tikzcd}"].join(
    "",
  )

  let imported_tikz = @engine.ffi_adapter_import_text_auto(adapter, tikz)
  debug_inspect(imported_tikz.renderer, content="None")
  inspect(imported_tikz.embed, content="false")
  debug_inspect(@engine.ffi_adapter_all_cell_ids(adapter), content="[1, 2, 3]")

  let starred_tikz = [
    "\\begin{tikzcd*}\n", "X \\arrow[r, \"g\"] & Y\n", "\\end{tikzcd*}",
  ].join("")
  let imported_starred = @engine.ffi_adapter_import_text_auto(adapter, starred_tikz)
  debug_inspect(imported_starred.renderer, content="None")
  inspect(imported_starred.embed, content="false")
  debug_inspect(@engine.ffi_adapter_all_cell_ids(adapter), content="[1, 2, 3]")

  let source = @engine.ffi_adapter_new()
  ignore(@engine.ffi_adapter_add_vertex(source, "X", 0, 0))
  let payload = @engine.ffi_adapter_export_base64(source)

  let imported_payload = @engine.ffi_adapter_import_text_auto(adapter, payload)
  inspect(imported_payload.payload, content=payload)
  debug_inspect(imported_payload.renderer, content="None")
  inspect(imported_payload.embed, content="false")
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
  let imported : Map[String, Json] = @json.from_json(@json.parse(imported_json))
  let imported_payload : String = @json.from_json(
    test_json_get(imported, "payload"),
  )
  let imported_embed : Bool = @json.from_json(test_json_get(imported, "embed"))
  inspect(imported_payload == @engine.ffi_adapter_export_base64(target), content="true")
  inspect(imported_embed, content="false")
  inspect(test_json_get(imported, "renderer") is Json::Null, content="true")
  inspect(test_json_get(imported, "macro_url") is Json::Null, content="true")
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
  let pasted : Map[String, Json] = @json.from_json(@json.parse(pasted_json))
  let pasted_payload : String = @json.from_json(
    test_json_get(pasted, "payload"),
  )
  let imported_ids : Array[Int32] = @json.from_json(
    test_json_get(pasted, "imported_ids"),
  )
  let remap : Array[Map[String, Json]] = @json.from_json(
    test_json_get(pasted, "id_remap"),
  )
  debug_inspect(imported_ids, content="[2, 3, 4]")
  inspect(remap.length(), content="3")
  let remap0_old : Int32 = @json.from_json(test_json_get(remap[0], "old_id"))
  let remap0_new : Int32 = @json.from_json(test_json_get(remap[0], "new_id"))
  inspect(remap0_old, content="1")
  inspect(remap0_new, content="2")
  inspect(
    pasted_payload == @engine.ffi_adapter_export_base64(target_paste),
    content="true",
  )
}

///|
test "ui ffi adapter exposes dependency graph queries" {
  let adapter = @engine.ffi_adapter_new()
  let source_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)
  let target_id = @engine.ffi_adapter_add_vertex(adapter, "B", 1, 0)
  let edge_id = @engine.ffi_adapter_add_edge(adapter, source_id, target_id, label="f")
  let higher_edge_id = @engine.ffi_adapter_add_edge(
    adapter,
    edge_id,
    target_id,
    label="alpha",
    options=@engine.EdgeOptions::at_level(2),
  )

  debug_inspect(@engine.ffi_adapter_dependencies_of(adapter, source_id), content="[3]")
  debug_inspect(@engine.ffi_adapter_dependencies_of(adapter, target_id), content="[3, 4]")
  debug_inspect(
    @engine.ffi_adapter_reverse_dependencies_of(adapter, edge_id),
    content="[1, 2]",
  )
  debug_inspect(
    @engine.ffi_adapter_transitive_dependencies(adapter, [source_id]),
    content="[1, 3, 4]",
  )
  debug_inspect(
    @engine.ffi_adapter_transitive_dependencies(adapter, [edge_id], exclude_roots=true),
    content="[4]",
  )
  debug_inspect(
    @engine.ffi_adapter_transitive_reverse_dependencies(adapter, [higher_edge_id]),
    content="[1, 2, 3, 4]",
  )
  debug_inspect(
    @engine.ffi_adapter_connected_components(adapter, [source_id]),
    content="[1, 2, 3, 4]",
  )
}

///|
test "ui ffi adapter supports incremental mutation without reload" {
  let adapter = @engine.ffi_adapter_new()
  let source_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)
  let target_id = @engine.ffi_adapter_add_vertex(adapter, "B", 2, 0)
  let edge_id = @engine.ffi_adapter_add_edge(adapter, source_id, target_id, label="f")

  inspect(@engine.ffi_adapter_set_cell_label(adapter, source_id, "A1"), content="true")
  inspect(
    @engine.ffi_adapter_set_cell_label_colour(
      adapter,
      edge_id,
      @engine.Colour::new(120, 100, 25, 1.0),
    ),
    content="true",
  )
  inspect(@engine.ffi_adapter_move_vertex(adapter, source_id, 5, 7), content="true")

  let options = @engine.EdgeOptions::at_level(9)
    .with_curve(2)
    .with_colour(@engine.Colour::new(0, 100, 50, 1.0))
    .with_style_head("epi")
  inspect(
    @engine.ffi_adapter_set_edge_options(adapter, edge_id, options),
    content="true",
  )
  inspect(
    @engine.ffi_adapter_set_edge_label_alignment(adapter, edge_id, "right"),
    content="true",
  )
  inspect(
    @engine.ffi_adapter_set_edge_label_position(adapter, edge_id, 80),
    content="true",
  )
  inspect(@engine.ffi_adapter_set_edge_offset(adapter, edge_id, 11), content="true")
  inspect(@engine.ffi_adapter_set_edge_curve(adapter, edge_id, -3), content="true")
  inspect(@engine.ffi_adapter_set_edge_shorten(adapter, edge_id, 6, 4), content="true")
  inspect(
    @engine.ffi_adapter_reconnect_edge(adapter, edge_id, target_id, source_id),
    content="true",
  )

  let quiver = @engine.Quiver::import_base64_v0(@engine.ffi_adapter_export_base64(adapter))

  let mut source_vertex : @engine.Vertex? = None
  let mut edge_value : @engine.Edge? = None
  for cell in quiver.all_cells() {
    match cell {
      @engine.CellData::Vertex(vertex) =>
        if vertex.cell.id == source_id {
          source_vertex = Some(vertex)
        }
      @engine.CellData::Edge(edge) =>
        if edge.cell.id == edge_id {
          edge_value = Some(edge)
        }
    }
  }

  match source_vertex {
    Some(vertex) => {
      inspect(vertex.cell.label, content="A1")
      // Base64 canonical export normalises positions by top-left offset.
      inspect(vertex.x, content="3")
      inspect(vertex.y, content="7")
    }
    None => abort("expected updated source vertex")
  }

  match edge_value {
    Some(edge) => {
      inspect(edge.cell.label, content="f")
      inspect(edge.cell.label_colour.h, content="120")
      inspect(edge.source == target_id, content="true")
      inspect(edge.target == source_id, content="true")
      inspect(edge.options.offset, content="11")
      inspect(edge.options.curve, content="-3")
      inspect(edge.options.shorten.source, content="6")
      inspect(edge.options.shorten.target, content="4")
      inspect(edge.options.style.head.name, content="epi")
      inspect(edge.options.level, content="1")
      inspect(edge.options.colour.h, content="0")
      inspect(
        edge.options.label_alignment is @engine.LabelAlignment::Right,
        content="true",
      )
      inspect(edge.options.label_position, content="80")
    }
    None => abort("expected updated edge")
  }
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
  let mut source_vertex : @engine.Vertex? = None
  let mut edge_value : @engine.Edge? = None
  for cell in quiver.all_cells() {
    match cell {
      @engine.CellData::Vertex(vertex) =>
        if vertex.cell.id == source_id {
          source_vertex = Some(vertex)
        }
      @engine.CellData::Edge(edge) =>
        if edge.cell.id == edge_id {
          edge_value = Some(edge)
        }
    }
  }

  match source_vertex {
    Some(vertex) => {
      inspect(vertex.cell.label, content="A2")
      // Base64 canonical export normalises positions by top-left offset.
      inspect(vertex.x, content="3")
      inspect(vertex.y, content="7")
    }
    None => abort("expected updated source vertex")
  }

  match edge_value {
    Some(edge) => {
      inspect(edge.cell.label_colour.h, content="120")
      inspect(edge.source == target_id, content="true")
      inspect(edge.target == source_id, content="true")
      inspect(edge.options.curve, content="-2")
      inspect(edge.options.style.head.name, content="epi")
      inspect(edge.options.level, content="1")
      inspect(edge.options.colour.h, content="0")
    }
    None => abort("expected updated edge")
  }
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
  let result : Map[String, Json] = @json.from_json(@json.parse(result_json))
  let label_results : Array[Bool] = @json.from_json(
    test_json_get(result, "label_results"),
  )
  let label_colour_results : Array[Bool] = @json.from_json(
    test_json_get(result, "label_colour_results"),
  )
  let vertex_position_results : Array[Bool] = @json.from_json(
    test_json_get(result, "vertex_position_results"),
  )
  let edge_option_results : Array[Bool] = @json.from_json(
    test_json_get(result, "edge_option_results"),
  )
  let edge_connection_results : Array[Bool] = @json.from_json(
    test_json_get(result, "edge_connection_results"),
  )
  debug_inspect(label_results, content="[true]")
  debug_inspect(label_colour_results, content="[true]")
  debug_inspect(vertex_position_results, content="[true]")
  debug_inspect(edge_option_results, content="[true]")
  debug_inspect(edge_connection_results, content="[true]")

  let payload : String = @json.from_json(test_json_get(result, "payload"))
  inspect(payload == @engine.ffi_adapter_export_base64(adapter), content="true")

  let quiver = @engine.Quiver::import_base64_v0(payload)
  let mut source_vertex : @engine.Vertex? = None
  let mut edge_value : @engine.Edge? = None
  for cell in quiver.all_cells() {
    match cell {
      @engine.CellData::Vertex(vertex) =>
        if vertex.cell.id == source_id {
          source_vertex = Some(vertex)
        }
      @engine.CellData::Edge(edge) =>
        if edge.cell.id == edge_id {
          edge_value = Some(edge)
        }
    }
  }

  match source_vertex {
    Some(vertex) => {
      inspect(vertex.cell.label, content="A-json")
      inspect(vertex.x, content="3")
      inspect(vertex.y, content="7")
    }
    None => abort("expected updated source vertex")
  }

  match edge_value {
    Some(edge) => {
      inspect(edge.cell.label_colour.h, content="120")
      inspect(edge.source == target_id, content="true")
      inspect(edge.target == source_id, content="true")
      inspect(edge.options.curve, content="-2")
      inspect(edge.options.style.body.name, content="barred")
      inspect(edge.options.style.head.name, content="epi")
    }
    None => abort("expected updated edge")
  }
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

  let snapshot = @engine.ffi_adapter_snapshot(adapter)
  inspect(snapshot.edges.length(), content="1")
  let edge = snapshot.edges[0]
  inspect(edge.level, content="1")
  inspect(edge.options.level, content="4")
  inspect(edge.options.curve, content="2")
  inspect(edge.options.offset, content="3")
}

///|
test "ui ffi adapter snapshot exposes js-friendly model data" {
  let adapter = @engine.ffi_adapter_new()
  let source_id = @engine.ffi_adapter_add_vertex(adapter, "A", 0, 0)
  let target_id = @engine.ffi_adapter_add_vertex(adapter, "B", 2, 1)
  let options = @engine.EdgeOptions::at_level(1)
    .with_label_alignment_over()
    .with_label_position(40)
    .with_offset(5)
    .with_curve(2)
    .with_radius(7)
    .with_angle(30)
    .with_shorten(3, 4)
    .with_shape_arc()
    .with_colour(@engine.Colour::new(120, 100, 25, 1.0))
    .with_edge_alignment(false, true)
    .with_style_tail("mono", side="top")
    .with_style_body("barred")
    .with_style_head("epi", side="bottom")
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

  let snapshot = @engine.ffi_adapter_snapshot(adapter)
  inspect(
    snapshot.payload == @engine.ffi_adapter_export_base64(adapter),
    content="true",
  )
  debug_inspect(snapshot.cell_ids, content="[1, 2, 3]")
  inspect(snapshot.vertices.length(), content="2")
  inspect(snapshot.edges.length(), content="1")
  inspect(snapshot.dependencies.length(), content="3")

  inspect(snapshot.vertices[0].id, content="1")
  inspect(snapshot.vertices[0].label, content="A")
  inspect(snapshot.vertices[0].label_colour.h, content="0")
  inspect(snapshot.vertices[1].id, content="2")
  inspect(snapshot.vertices[1].x, content="2")
  inspect(snapshot.vertices[1].y, content="1")

  let edge = snapshot.edges[0]
  inspect(edge.id, content="3")
  inspect(edge.source_id, content="1")
  inspect(edge.target_id, content="2")
  inspect(edge.source_projection.kind, content="vertex")
  inspect(edge.source_projection.has_vertex_endpoint, content="false")
  inspect(edge.target_projection.kind, content="vertex")
  inspect(edge.target_projection.has_vertex_endpoint, content="false")
  inspect(edge.label, content="f")
  inspect(edge.label_colour.h, content="240")
  inspect(edge.options.label_alignment, content="over")
  inspect(edge.options.label_position, content="40")
  inspect(edge.options.offset, content="5")
  inspect(edge.options.curve, content="2")
  inspect(edge.options.radius, content="7")
  inspect(edge.options.angle, content="30")
  inspect(edge.options.shorten_source, content="3")
  inspect(edge.options.shorten_target, content="4")
  inspect(edge.options.shape, content="arc")
  inspect(edge.options.colour.h, content="120")
  inspect(edge.options.edge_alignment_source, content="false")
  inspect(edge.options.edge_alignment_target, content="true")
  inspect(edge.options.style.tail.name, content="mono")
  inspect(edge.options.style.tail.side, content="top")
  inspect(edge.options.style.body.name, content="barred")
  inspect(edge.options.style.head.name, content="epi")
  inspect(edge.options.style.head.side, content="bottom")

  inspect(snapshot.dependencies[0].cell_id, content="1")
  inspect(snapshot.dependencies[0].dependencies.length(), content="1")
  inspect(snapshot.dependencies[0].dependencies[0].cell_id, content="3")
  inspect(snapshot.dependencies[0].dependencies[0].role, content="source")
  inspect(snapshot.dependencies[0].reverse_dependencies.length(), content="0")
  inspect(snapshot.dependencies[2].cell_id, content="3")
  inspect(snapshot.dependencies[2].dependencies.length(), content="0")
  inspect(snapshot.dependencies[2].reverse_dependencies.length(), content="2")
  inspect(snapshot.dependencies[2].reverse_dependencies[0].cell_id, content="1")
  inspect(
    snapshot.dependencies[2].reverse_dependencies[0].role,
    content="source",
  )
  inspect(snapshot.dependencies[2].reverse_dependencies[1].cell_id, content="2")
  inspect(
    snapshot.dependencies[2].reverse_dependencies[1].role,
    content="target",
  )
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

  let snapshot_json = @engine.ffi_adapter_snapshot_json(adapter)
  let root : Map[String, Json] = @json.from_json(@json.parse(snapshot_json))
  let payload : String = @json.from_json(test_json_get(root, "payload"))
  inspect(payload == @engine.ffi_adapter_export_base64(adapter), content="true")

  let cell_ids : Array[Int32] = @json.from_json(test_json_get(root, "cell_ids"))
  debug_inspect(cell_ids, content="[1, 2, 3]")

  let vertices : Array[Map[String, Json]] = @json.from_json(
    test_json_get(root, "vertices"),
  )
  inspect(vertices.length(), content="2")
  let vertex0_label : String = @json.from_json(
    test_json_get(vertices[0], "label"),
  )
  inspect(vertex0_label, content="A")

  let edges : Array[Map[String, Json]] = @json.from_json(
    test_json_get(root, "edges"),
  )
  inspect(edges.length(), content="1")
  let edge0_source : Int32 = @json.from_json(
    test_json_get(edges[0], "source_id"),
  )
  let edge0_target : Int32 = @json.from_json(
    test_json_get(edges[0], "target_id"),
  )
  let edge0_label : String = @json.from_json(test_json_get(edges[0], "label"))
  inspect(edge0_source, content="1")
  inspect(edge0_target, content="2")
  inspect(edge0_label, content="f")
  let edge0_source_projection : Map[String, Json] = @json.from_json(
    test_json_get(edges[0], "source_projection"),
  )
  let edge0_source_projection_kind : String = @json.from_json(
    test_json_get(edge0_source_projection, "kind"),
  )
  let edge0_source_projection_has_vertex_endpoint : Bool = @json.from_json(
    test_json_get(edge0_source_projection, "has_vertex_endpoint"),
  )
  inspect(edge0_source_projection_kind, content="vertex")
  inspect(edge0_source_projection_has_vertex_endpoint, content="false")

  let edge_options : Map[String, Json] = @json.from_json(
    test_json_get(edges[0], "options"),
  )
  let edge_label_alignment : String = @json.from_json(
    test_json_get(edge_options, "label_alignment"),
  )
  inspect(edge_label_alignment, content="right")
  let edge_style : Map[String, Json] = @json.from_json(
    test_json_get(edge_options, "style"),
  )
  let edge_style_name : String = @json.from_json(
    test_json_get(edge_style, "name"),
  )
  inspect(edge_style_name, content="arrow")
  let edge_style_body : Map[String, Json] = @json.from_json(
    test_json_get(edge_style, "body"),
  )
  let edge_style_body_name : String = @json.from_json(
    test_json_get(edge_style_body, "name"),
  )
  inspect(edge_style_body_name, content="barred")
  let edge_style_head : Map[String, Json] = @json.from_json(
    test_json_get(edge_style, "head"),
  )
  let edge_style_head_name : String = @json.from_json(
    test_json_get(edge_style_head, "name"),
  )
  inspect(edge_style_head_name, content="epi")

  let dependencies : Array[Map[String, Json]] = @json.from_json(
    test_json_get(root, "dependencies"),
  )
  inspect(dependencies.length(), content="3")
  let deps0 : Array[Map[String, Json]] = @json.from_json(
    test_json_get(dependencies[0], "dependencies"),
  )
  let rev_deps2 : Array[Map[String, Json]] = @json.from_json(
    test_json_get(dependencies[2], "reverse_dependencies"),
  )
  inspect(deps0.length(), content="1")
  let deps0_cell_id : Int32 = @json.from_json(
    test_json_get(deps0[0], "cell_id"),
  )
  let deps0_role : String = @json.from_json(test_json_get(deps0[0], "role"))
  inspect(deps0_cell_id, content="3")
  inspect(deps0_role, content="source")
  inspect(rev_deps2.length(), content="2")
  let rev_deps2_0_cell_id : Int32 = @json.from_json(
    test_json_get(rev_deps2[0], "cell_id"),
  )
  let rev_deps2_0_role : String = @json.from_json(
    test_json_get(rev_deps2[0], "role"),
  )
  let rev_deps2_1_cell_id : Int32 = @json.from_json(
    test_json_get(rev_deps2[1], "cell_id"),
  )
  let rev_deps2_1_role : String = @json.from_json(
    test_json_get(rev_deps2[1], "role"),
  )
  inspect(rev_deps2_0_cell_id, content="1")
  inspect(rev_deps2_0_role, content="source")
  inspect(rev_deps2_1_cell_id, content="2")
  inspect(rev_deps2_1_role, content="target")
}
