///|
fn browser_contains_id(ids : Array[Int32], target : Int32) -> Bool {
  for id in ids {
    if id == target {
      return true
    }
  }
  false
}

///|
fn browser_json_required_field(root : Map[String, Json], key : String) -> Json {
  match root.get(key) {
    Some(value) => value
    None => abort("missing runtime json field: " + key)
  }
}

///|
fn browser_parse_added_id(result_json : String) -> Int32 raise {
  let root : Map[String, Json] = @json.from_json(@json.parse(result_json))
  @json.from_json(browser_json_required_field(root, "id"))
}

///|
fn browser_parse_removed_ids(result_json : String) -> Array[Int32] raise {
  let root : Map[String, Json] = @json.from_json(@json.parse(result_json))
  @json.from_json(browser_json_required_field(root, "removed_ids"))
}

///|
fn browser_int_array_json_string(values : Array[Int32]) -> String {
  browser_int_array_json(values).stringify()
}

///|
fn browser_int_array_json(values : Array[Int32]) -> Json {
  let out : Array[Json] = []
  for value in values {
    out.push(Json::number(value.to_double()))
  }
  Json::array(out)
}

///|
fn runtime_dispatch_action_name(root : Map[String, Json]) -> String raise {
  match root.get("action") {
    Some(action_json) => @json.from_json(action_json)
    None =>
      match root.get("type") {
        Some(action_json) => @json.from_json(action_json)
        None => abort("missing runtime dispatch action")
      }
  }
}

///|
fn runtime_dispatch_input_json(root : Map[String, Json]) -> String {
  match root.get("input") {
    Some(input) => input.stringify()
    None => "{}"
  }
}

///|
fn runtime_dispatch_optional_string(
  root : Map[String, Json],
  key : String,
) -> String? {
  match root.get(key) {
    Some(Json::String(value)) => Some(value)
    _ => None
  }
}

///|
fn runtime_dispatch_optional_bool(
  root : Map[String, Json],
  key : String,
) -> Bool? {
  match root.get(key) {
    Some(Json::True) => Some(true)
    Some(Json::False) => Some(false)
    _ => None
  }
}

///|
fn runtime_dispatch_raw_input(root : Map[String, Json]) -> String {
  match root.get("input") {
    Some(Json::String(value)) => value
    Some(value) => value.stringify()
    None => ""
  }
}

///|
fn runtime_dispatch_input_object(
  root : Map[String, Json],
) -> Map[String, Json] raise {
  @json.from_json(browser_json_required_field(root, "input"))
}

///|
fn runtime_dispatch_input_object_or_empty(
  root : Map[String, Json],
) -> Map[String, Json] {
  match root.get("input") {
    Some(Json::Object(input)) => input
    _ => Map([])
  }
}

///|
fn runtime_dispatch_bool_from_object(
  input : Map[String, Json],
  key : String,
  default_value : Bool,
) -> Bool {
  match runtime_dispatch_optional_bool(input, key) {
    Some(value) => value
    None => default_value
  }
}

///|
fn runtime_dispatch_optional_int(
  input : Map[String, Json],
  key : String,
) -> Int32? raise {
  match input.get(key) {
    Some(Json::Null) => None
    Some(value) => Some(@json.from_json(value))
    None => None
  }
}

///|
fn runtime_dispatch_optional_double(
  input : Map[String, Json],
  key : String,
) -> Double? raise {
  match input.get(key) {
    Some(Json::Null) => None
    Some(value) => Some(@json.from_json(value))
    None => None
  }
}

///|
fn runtime_dispatch_payload_input(root : Map[String, Json]) -> String raise {
  match root.get("input") {
    Some(Json::String(payload)) => payload
    Some(Json::Object(input)) =>
      @json.from_json(browser_json_required_field(input, "payload"))
    Some(value) => @json.from_json(value)
    None => abort("missing payload input")
  }
}

///|
fn runtime_dispatch_action_json_string(action : Json) -> String {
  match action {
    Json::String(raw_action_json) => raw_action_json
    _ => action.stringify()
  }
}

///|
fn runtime_dispatch_many_input(
  batch_json : String,
) -> (Array[Json], Bool) raise {
  let root = @json.parse(batch_json)
  match root {
    Json::Array(actions) => (actions, false)
    Json::Object(config) => {
      let actions : Array[Json] = @json.from_json(
        browser_json_required_field(config, "actions"),
      )
      let stop_on_error = runtime_dispatch_bool_from_object(
        config, "stop_on_error", false,
      )
      (actions, stop_on_error)
    }
    _ => abort("dispatch_many_json expects array or object with actions")
  }
}

///|
fn runtime_dispatch_result_ok(result : Json) -> Bool {
  match result {
    Json::Object(root) =>
      match root.get("ok") {
        Some(Json::True) => true
        _ => false
      }
    _ => false
  }
}

///|
fn runtime_dispatch_error_message_from_json(value : Json) -> String? {
  match value {
    Json::String(message) => Some(message)
    Json::Object(root) =>
      match root.get("message") {
        Some(Json::String(message)) => Some(message)
        _ => None
      }
    _ => None
  }
}

///|
fn runtime_import_result_failure_message(result : Json) -> String? {
  match result {
    Json::Object(root) =>
      match root.get("ok") {
        Some(Json::False) =>
          match root.get("error") {
            Some(raw_error) =>
              match runtime_dispatch_error_message_from_json(raw_error) {
                Some(message) => Some(message)
                None => Some("import failed")
              }
            None => Some("import failed")
          }
        _ => None
      }
    _ => None
  }
}

///|
fn runtime_is_import_action(action : String) -> Bool {
  action == "import_text_auto_json" ||
  action == "import_share_url_json" ||
  action == "import_share_text_json" ||
  action == "import_tikz_cd_json" ||
  action == "import_fletcher_json" ||
  action == "import_html_embed_json"
}

///|
fn runtime_dispatch_action_hint(action_json : String) -> String {
  let parsed = try @json.parse(action_json) catch {
    _ => return "unknown"
  }
  match parsed {
    Json::Object(root) =>
      match root.get("action") {
        Some(Json::String(action)) => action
        _ =>
          match root.get("type") {
            Some(Json::String(action)) => action
            _ => "unknown"
          }
      }
    _ => "unknown"
  }
}

///|
fn runtime_dispatch_safe_error_json(
  action : String,
  error : String,
  payload : String,
  selection : Array[Int32],
) -> String {
  Json::object({
    "ok": Json::boolean(false),
    "action": Json::string(action),
    "result": Json::null(),
    "payload": Json::string(payload),
    "selection": browser_int_array_json(selection),
    "error": Json::string(error),
  }).stringify()
}

///|
fn runtime_dispatch_many_safe_error_json(
  error : String,
  payload : String,
  selection : Array[Int32],
) -> String {
  Json::object({
    "ok": Json::boolean(false),
    "processed": Json::number(0.0),
    "results": Json::array([]),
    "payload": Json::string(payload),
    "selection": browser_int_array_json(selection),
    "error": Json::string(error),
  }).stringify()
}

///|
fn runtime_dispatch_optional_object(
  root : Map[String, Json],
  key : String,
) -> Map[String, Json]? {
  match root.get(key) {
    Some(Json::Object(value)) => Some(value)
    _ => None
  }
}

///|
fn runtime_dispatch_object_field_or_self(
  input : Map[String, Json],
  key : String,
) -> Map[String, Json] {
  match runtime_dispatch_optional_object(input, key) {
    Some(value) => value
    None => input
  }
}

///|
fn runtime_dispatch_colour_from_json(raw : Json) -> @engine.Colour raise {
  let root : Map[String, Json] = @json.from_json(raw)
  let h : Int32 = @json.from_json(browser_json_required_field(root, "h"))
  let s : Int32 = @json.from_json(browser_json_required_field(root, "s"))
  let l : Int32 = @json.from_json(browser_json_required_field(root, "l"))
  let a : Double = @json.from_json(browser_json_required_field(root, "a"))
  @engine.Colour::new(h, s, l, a)
}

///|
fn runtime_dispatch_tikz_settings_from_input(
  input : Map[String, Json],
) -> @engine.TikzCdExportSettings {
  let settings_input = runtime_dispatch_object_field_or_self(input, "settings")
  let defaults = @engine.TikzCdExportSettings::default()
  let settings = defaults
  .with_centre_diagram(
    value=runtime_dispatch_bool_from_object(
      settings_input,
      "centre_diagram",
      defaults.centre_diagram,
    ),
  )
  .with_ampersand_replacement(
    value=runtime_dispatch_bool_from_object(
      settings_input,
      "ampersand_replacement",
      defaults.ampersand_replacement,
    ),
  )
  .with_cramped(
    value=runtime_dispatch_bool_from_object(
      settings_input,
      "cramped",
      defaults.cramped,
    ),
  )
  .with_standalone(
    value=runtime_dispatch_bool_from_object(
      settings_input,
      "standalone",
      defaults.standalone,
    ),
  )
  match runtime_dispatch_optional_string(settings_input, "package_version") {
    Some("1.2.0") => settings.with_package_version(@engine.V1_2_0)
    Some("1.6.0") => settings.with_package_version(@engine.V1_6_0)
    Some("1.7.0") => settings.with_package_version(@engine.V1_7_0)
    _ => settings
  }
}

///|
fn runtime_dispatch_tikz_options_from_input(
  input : Map[String, Json],
) -> @engine.TikzCdExportOptions raise {
  let options_input = runtime_dispatch_object_field_or_self(input, "options")
  let mut options = @engine.TikzCdExportOptions::default()
  if runtime_dispatch_optional_string(options_input, "macro_text") is Some(text) {
    options = options.with_macro_text(text)
  }

  match runtime_dispatch_optional_string(options_input, "share_base_url") {
    Some(value) => options = options.with_share_base_url(value)
    None => ()
  }
  match runtime_dispatch_optional_string(options_input, "macro_url") {
    Some(value) => options = options.with_macro_url(value)
    None => ()
  }
  match runtime_dispatch_optional_string(options_input, "renderer") {
    Some(value) => options = options.with_renderer(value)
    None => ()
  }

  match options_input.get("sep") {
    Some(Json::Number(value, ..)) => options = options.with_sep_em(value)
    Some(Json::Object(sep_input)) => {
      let mut sep = @engine.TikzCdSepOptions::default()
      let mut has_sep_override = false

      match runtime_dispatch_optional_double(sep_input, "em") {
        Some(value) => {
          sep = sep.with_em(value)
          has_sep_override = true
        }
        None => ()
      }
      match runtime_dispatch_optional_int(sep_input, "column_hundredths") {
        Some(value) => {
          sep = sep.with_column_em(value.to_double() / 100.0)
          has_sep_override = true
        }
        None => ()
      }
      match runtime_dispatch_optional_int(sep_input, "row_hundredths") {
        Some(value) => {
          sep = sep.with_row_em(value.to_double() / 100.0)
          has_sep_override = true
        }
        None => ()
      }
      match runtime_dispatch_optional_double(sep_input, "column_em") {
        Some(value) => {
          sep = sep.with_column_em(value)
          has_sep_override = true
        }
        None => ()
      }
      match runtime_dispatch_optional_double(sep_input, "row_em") {
        Some(value) => {
          sep = sep.with_row_em(value)
          has_sep_override = true
        }
        None => ()
      }

      if has_sep_override {
        options = options.with_sep(sep)
      }
    }
    _ => ()
  }

  match runtime_dispatch_optional_double(options_input, "sep_em") {
    Some(value) => options = options.with_sep_em(value)
    None => ()
  }
  match runtime_dispatch_optional_double(options_input, "column_sep_em") {
    Some(value) => options = options.with_column_sep_em(value)
    None => ()
  }
  match runtime_dispatch_optional_double(options_input, "row_sep_em") {
    Some(value) => options = options.with_row_sep_em(value)
    None => ()
  }

  options
}

///|
fn runtime_dispatch_tikz_definitions_from_input(
  input : Map[String, Json],
) -> @engine.TikzCdExportDefinitions raise {
  let mut definitions = @engine.TikzCdExportDefinitions::default()
  let definitions_input = match
    runtime_dispatch_optional_object(input, "definitions") {
    Some(value) => value
    None => return definitions
  }
  let colours_input = match
    runtime_dispatch_optional_object(definitions_input, "colours") {
    Some(value) => value
    None => return definitions
  }

  let colour_names : Array[String] = []
  colours_input.each((name, _) => colour_names.push(name))
  colour_names.sort()
  for name in colour_names {
    match colours_input.get(name) {
      Some(value) =>
        definitions = definitions.with_colour(
          name,
          runtime_dispatch_colour_from_json(value),
        )
      None => ()
    }
  }
  definitions
}

///|
fn runtime_dispatch_fletcher_settings_from_input(
  input : Map[String, Json],
) -> @engine.FletcherExportSettings {
  let settings_input = runtime_dispatch_object_field_or_self(input, "settings")
  let defaults = @engine.FletcherExportSettings::default()
  defaults.with_centre_diagram(
    value=runtime_dispatch_bool_from_object(
      settings_input,
      "centre_diagram",
      defaults.centre_diagram,
    ),
  )
}

///|
fn runtime_dispatch_fletcher_options_from_input(
  input : Map[String, Json],
) -> @engine.FletcherExportOptions {
  let options_input = runtime_dispatch_object_field_or_self(input, "options")
  let mut options = @engine.FletcherExportOptions::default()
  if runtime_dispatch_optional_string(options_input, "macro_text") is Some(text) {
    options = options.with_macro_text(text)
  }

  match runtime_dispatch_optional_string(options_input, "share_base_url") {
    Some(value) => options = options.with_share_base_url(value)
    None => ()
  }
  match runtime_dispatch_optional_string(options_input, "macro_url") {
    Some(value) => options = options.with_macro_url(value)
    None => ()
  }
  match runtime_dispatch_optional_string(options_input, "renderer") {
    Some(value) => options = options.with_renderer(value)
    None => ()
  }

  options
}

///|
fn runtime_dispatch_html_options_from_input(
  input : Map[String, Json],
) -> @engine.HtmlEmbedExportOptions raise {
  let options_input = runtime_dispatch_object_field_or_self(input, "options")
  let mut options = @engine.HtmlEmbedExportOptions::default().with_scale(
    runtime_dispatch_optional_double(options_input, "scale").unwrap_or(0.0),
  )
  if runtime_dispatch_optional_string(options_input, "macro_text") is Some(text) {
    options = options.with_macro_text(text)
  }
  if runtime_dispatch_optional_string(options_input, "theme") is Some("dark") {
    options = options.with_dark_theme()
  }

  match runtime_dispatch_optional_string(options_input, "share_base_url") {
    Some(value) => options = options.with_share_base_url(value)
    None => ()
  }
  match runtime_dispatch_optional_string(options_input, "macro_url") {
    Some(value) => options = options.with_macro_url(value)
    None => ()
  }
  match runtime_dispatch_optional_string(options_input, "renderer") {
    Some(value) => options = options.with_renderer(value)
    None => ()
  }

  options
}

///|
fn runtime_dispatch_html_settings_from_input(
  input : Map[String, Json],
  options : @engine.HtmlEmbedExportOptions,
) -> @engine.HtmlEmbedExportSettings raise {
  let settings_input = runtime_dispatch_object_field_or_self(input, "settings")
  let base_url = match
    runtime_dispatch_optional_string(settings_input, "base_url") {
    Some(value) => value
    None =>
      match options.share_base_url {
        Some(value) => value
        None => "https://q.uiver.app"
      }
  }

  let defaults = @engine.HtmlEmbedExportSettings::default(base_url)
  let mut settings = defaults
  let width = runtime_dispatch_optional_int(settings_input, "width")
  let height = runtime_dispatch_optional_int(settings_input, "height")
  let diagram_width = runtime_dispatch_optional_int(
    settings_input, "diagram_width",
  )
  let diagram_height = runtime_dispatch_optional_int(
    settings_input, "diagram_height",
  )
  let embed_padding = runtime_dispatch_optional_int(
    settings_input, "embed_padding",
  )

  let use_fixed_size = match
    runtime_dispatch_optional_bool(settings_input, "fixed_size") {
    Some(value) => value
    None =>
      match width {
        Some(_) => true
        None =>
          match height {
            Some(_) => true
            None => false
          }
      }
  }

  if use_fixed_size {
    settings = settings.with_fixed_size(
      match width {
        Some(value) => value
        None => defaults.width
      },
      match height {
        Some(value) => value
        None => defaults.height
      },
    )
  } else {
    settings = settings.with_dynamic_size(
      match diagram_width {
        Some(value) => value
        None => defaults.diagram_width
      },
      match diagram_height {
        Some(value) => value
        None => defaults.diagram_height
      },
      embed_padding=match embed_padding {
        Some(value) => value
        None => defaults.embed_padding
      },
    )
  }

  settings
}

///|
fn runtime_label_alignment_name(alignment : @engine.LabelAlignment) -> String {
  match alignment {
    @engine.LabelAlignment::Left => "left"
    @engine.LabelAlignment::Centre => "centre"
    @engine.LabelAlignment::Right => "right"
    @engine.LabelAlignment::Over => "over"
  }
}

///|
fn runtime_shape_name(shape : @engine.EdgeShape) -> String {
  match shape {
    @engine.EdgeShape::Bezier => "bezier"
    @engine.EdgeShape::Arc => "arc"
  }
}

///|
fn runtime_colour_json(colour : @engine.Colour) -> Json {
  Json::object({
    "h": Json::number(colour.h.to_double()),
    "s": Json::number(colour.s.to_double()),
    "l": Json::number(colour.l.to_double()),
    "a": Json::number(colour.a),
  })
}

///|
fn runtime_endpoint_style_json(style : @engine.EdgeEndpointStyle) -> Json {
  Json::object({
    "name": Json::string(style.name),
    "side": Json::string(style.side),
  })
}

///|
fn runtime_style_json(style : @engine.EdgeStyle) -> Json {
  Json::object({
    "name": Json::string(style.name),
    "tail": runtime_endpoint_style_json(style.tail),
    "body": runtime_endpoint_style_json(style.body),
    "head": runtime_endpoint_style_json(style.head),
  })
}

///|
fn runtime_edge_options_json(options : @engine.EdgeOptions) -> Json {
  Json::object({
    "label_alignment": Json::string(
      runtime_label_alignment_name(options.label_alignment),
    ),
    "label_position": Json::number(options.label_position.to_double()),
    "offset": Json::number(options.offset.to_double()),
    "curve": Json::number(options.curve.to_double()),
    "radius": Json::number(options.radius.to_double()),
    "angle": Json::number(options.angle.to_double()),
    "shorten_source": Json::number(options.shorten.source.to_double()),
    "shorten_target": Json::number(options.shorten.target.to_double()),
    "level": Json::number(options.level.to_double()),
    "shape": Json::string(runtime_shape_name(options.shape)),
    "colour": runtime_colour_json(options.colour),
    "edge_alignment_source": Json::boolean(options.edge_alignment.source),
    "edge_alignment_target": Json::boolean(options.edge_alignment.target),
    "style": runtime_style_json(options.style),
  })
}

///|
fn runtime_cell_data_json(cell_data : @engine.CellData) -> Json {
  match cell_data {
    @engine.CellData::Vertex(vertex) =>
      Json::object({
        "kind": Json::string("vertex"),
        "id": Json::number(vertex.cell.id.to_double()),
        "level": Json::number(vertex.cell.level.to_double()),
        "label": Json::string(vertex.cell.label),
        "label_colour": runtime_colour_json(vertex.cell.label_colour),
        "x": Json::number(vertex.x.to_double()),
        "y": Json::number(vertex.y.to_double()),
      })
    @engine.CellData::Edge(edge) =>
      Json::object({
        "kind": Json::string("edge"),
        "id": Json::number(edge.cell.id.to_double()),
        "level": Json::number(edge.cell.level.to_double()),
        "label": Json::string(edge.cell.label),
        "label_colour": runtime_colour_json(edge.cell.label_colour),
        "source_id": Json::number(edge.source.to_double()),
        "target_id": Json::number(edge.target.to_double()),
        "options": runtime_edge_options_json(edge.options),
      })
  }
}

///|
fn runtime_cell_data_array_json_string(
  cell_data : Array[@engine.CellData],
) -> String {
  let out : Array[Json] = []
  for cell in cell_data {
    out.push(runtime_cell_data_json(cell))
  }
  Json::array(out).stringify()
}

///|
fn runtime_preview_reconnect_plan_json(
  plan : @engine.QuiverReconnectPreviewPlan,
) -> Json {
  let edges : Array[Json] = []
  for edge in plan.edges {
    edges.push(runtime_cell_data_json(@engine.CellData::from_edge(edge)))
  }
  Json::object({
    "edge_id": Json::number(plan.edge_id.to_double()),
    "edges": Json::array(edges),
  })
}

///|
fn runtime_edge_options_with_label_alignment(
  options : @engine.EdgeOptions,
  label_alignment : String,
) -> @engine.EdgeOptions {
  if label_alignment == "left" {
    return options.with_label_alignment_left()
  }
  if label_alignment == "centre" || label_alignment == "center" {
    return options.with_label_alignment_centre()
  }
  if label_alignment == "right" {
    return options.with_label_alignment_right()
  }
  if label_alignment == "over" {
    return options.with_label_alignment_over()
  }
  abort("invalid label_alignment in edge options patch: " + label_alignment)
}

///|
fn runtime_edge_options_with_shape(
  options : @engine.EdgeOptions,
  shape : String,
) -> @engine.EdgeOptions {
  if shape == "bezier" {
    return options.with_shape_bezier()
  }
  if shape == "arc" {
    return options.with_shape_arc()
  }
  abort("invalid shape in edge options patch: " + shape)
}

///|
fn runtime_patch_edge_options_from_map(
  options : @engine.EdgeOptions,
  patch : Map[String, Json],
) -> @engine.EdgeOptions raise {
  let mut out = options

  match runtime_dispatch_optional_string(patch, "label_alignment") {
    Some(value) => out = runtime_edge_options_with_label_alignment(out, value)
    None => ()
  }
  match runtime_dispatch_optional_int(patch, "label_position") {
    Some(value) => out = out.with_label_position(value)
    None => ()
  }
  match runtime_dispatch_optional_int(patch, "offset") {
    Some(value) => out = out.with_offset(value)
    None => ()
  }
  match runtime_dispatch_optional_int(patch, "curve") {
    Some(value) => out = out.with_curve(value)
    None => ()
  }
  match runtime_dispatch_optional_int(patch, "radius") {
    Some(value) => out = out.with_radius(value)
    None => ()
  }
  match runtime_dispatch_optional_int(patch, "angle") {
    Some(value) => out = out.with_angle(value)
    None => ()
  }
  match runtime_dispatch_optional_int(patch, "level") {
    Some(value) => out = out.with_level(value)
    None => ()
  }
  match runtime_dispatch_optional_string(patch, "shape") {
    Some(value) => out = runtime_edge_options_with_shape(out, value)
    None => ()
  }
  match runtime_dispatch_optional_object(patch, "colour") {
    Some(value) =>
      out = out.with_colour(
        runtime_dispatch_colour_from_json(Json::object(value)),
      )
    None => ()
  }

  match runtime_dispatch_optional_object(patch, "shorten") {
    Some(value) => {
      let source = match runtime_dispatch_optional_int(value, "source") {
        Some(raw) => raw
        None => out.shorten.source
      }
      let target = match runtime_dispatch_optional_int(value, "target") {
        Some(raw) => raw
        None => out.shorten.target
      }
      out = out.with_shorten(source, target)
    }
    None => ()
  }
  match runtime_dispatch_optional_int(patch, "shorten_source") {
    Some(value) => out = out.with_shorten(value, out.shorten.target)
    None => ()
  }
  match runtime_dispatch_optional_int(patch, "shorten_target") {
    Some(value) => out = out.with_shorten(out.shorten.source, value)
    None => ()
  }

  match runtime_dispatch_optional_object(patch, "edge_alignment") {
    Some(value) => {
      let source = match runtime_dispatch_optional_bool(value, "source") {
        Some(raw) => raw
        None => out.edge_alignment.source
      }
      let target = match runtime_dispatch_optional_bool(value, "target") {
        Some(raw) => raw
        None => out.edge_alignment.target
      }
      out = out.with_edge_alignment(source, target)
    }
    None => ()
  }
  match runtime_dispatch_optional_bool(patch, "edge_alignment_source") {
    Some(value) => out = out.with_edge_alignment_source(value)
    None => ()
  }
  match runtime_dispatch_optional_bool(patch, "edge_alignment_target") {
    Some(value) => out = out.with_edge_alignment_target(value)
    None => ()
  }

  match runtime_dispatch_optional_string(patch, "style_name") {
    Some(value) => out = out.with_style_name(value)
    None => ()
  }
  let tail_name = runtime_dispatch_optional_string(patch, "style_tail_name")
  let tail_side = runtime_dispatch_optional_string(patch, "style_tail_side")
  if tail_name is Some(_) || tail_side is Some(_) {
    out = out.with_style_tail(
      match tail_name {
        Some(value) => value
        None => out.style.tail.name
      },
      side=match tail_side {
        Some(value) => value
        None => out.style.tail.side
      },
    )
  }
  let body_name = runtime_dispatch_optional_string(patch, "style_body_name")
  let body_side = runtime_dispatch_optional_string(patch, "style_body_side")
  if body_name is Some(_) || body_side is Some(_) {
    out = out.with_style_body(
      match body_name {
        Some(value) => value
        None => out.style.body.name
      },
      side=match body_side {
        Some(value) => value
        None => out.style.body.side
      },
    )
  }
  let head_name = runtime_dispatch_optional_string(patch, "style_head_name")
  let head_side = runtime_dispatch_optional_string(patch, "style_head_side")
  if head_name is Some(_) || head_side is Some(_) {
    out = out.with_style_head(
      match head_name {
        Some(value) => value
        None => out.style.head.name
      },
      side=match head_side {
        Some(value) => value
        None => out.style.head.side
      },
    )
  }

  match runtime_dispatch_optional_object(patch, "style") {
    Some(style_patch) => {
      match runtime_dispatch_optional_string(style_patch, "name") {
        Some(value) => out = out.with_style_name(value)
        None => ()
      }
      match runtime_dispatch_optional_object(style_patch, "tail") {
        Some(tail_patch) => {
          let tail_name = match
            runtime_dispatch_optional_string(tail_patch, "name") {
            Some(value) => value
            None => out.style.tail.name
          }
          let tail_side = match
            runtime_dispatch_optional_string(tail_patch, "side") {
            Some(value) => value
            None => out.style.tail.side
          }
          out = out.with_style_tail(tail_name, side=tail_side)
        }
        None => ()
      }
      match runtime_dispatch_optional_object(style_patch, "body") {
        Some(body_patch) => {
          let body_name = match
            runtime_dispatch_optional_string(body_patch, "name") {
            Some(value) => value
            None => out.style.body.name
          }
          let body_side = match
            runtime_dispatch_optional_string(body_patch, "side") {
            Some(value) => value
            None => out.style.body.side
          }
          out = out.with_style_body(body_name, side=body_side)
        }
        None => ()
      }
      match runtime_dispatch_optional_object(style_patch, "head") {
        Some(head_patch) => {
          let head_name = match
            runtime_dispatch_optional_string(head_patch, "name") {
            Some(value) => value
            None => out.style.head.name
          }
          let head_side = match
            runtime_dispatch_optional_string(head_patch, "side") {
            Some(value) => value
            None => out.style.head.side
          }
          out = out.with_style_head(head_name, side=head_side)
        }
        None => ()
      }
    }
    None => ()
  }

  out
}

///|
fn runtime_patch_edge_options_input_from_json(
  input_json : String,
) -> (Int32, Map[String, Json]) raise {
  let root : Map[String, Json] = @json.from_json(@json.parse(input_json))
  let edge_id : Int32 = @json.from_json(
    browser_json_required_field(root, "edge_id"),
  )

  let patch = match runtime_dispatch_optional_object(root, "patch") {
    Some(value) => value
    None => root
  }
  let options_patch = match runtime_dispatch_optional_object(patch, "options") {
    Some(value) => value
    None => patch
  }
  (edge_id, options_patch)
}

///|
fn runtime_edge_id_input_from_json(input_json : String) -> Int32 raise {
  let root : Map[String, Json] = @json.from_json(@json.parse(input_json))
  @json.from_json(browser_json_required_field(root, "edge_id"))
}

///|
fn runtime_flip_side(side : String) -> String {
  match side {
    "top" => "bottom"
    "bottom" => "top"
    _ => side
  }
}

///|
fn runtime_reverse_loop_angle(angle : Int32) -> Int32 {
  let mut normalized = (angle + 360) % 360
  if normalized < 0 {
    normalized += 360
  }
  normalized - 180
}

///|
fn runtime_flip_options(
  options : @engine.EdgeOptions,
  is_loop : Bool,
  flip_arrow : Bool,
) -> @engine.EdgeOptions {
  let mut out = match options.label_alignment {
    @engine.LabelAlignment::Left => options.with_label_alignment_right()
    @engine.LabelAlignment::Centre => options.with_label_alignment_centre()
    @engine.LabelAlignment::Right => options.with_label_alignment_left()
    @engine.LabelAlignment::Over => options.with_label_alignment_over()
  }

  if flip_arrow {
    out = out.with_offset(-out.offset).with_curve(-out.curve)
    if is_loop {
      out = out.with_radius(-out.radius)
    }
    if out.style.name == "arrow" {
      if out.style.tail.name is ("hook" | "coil") {
        out = out.with_style_tail(
          out.style.tail.name,
          side=runtime_flip_side(out.style.tail.side),
        )
      }
      if out.style.head.name == "harpoon" {
        out = out.with_style_head(
          "harpoon",
          side=runtime_flip_side(out.style.head.side),
        )
      }
    }
  }

  out
}

///|
fn runtime_find_edge(
  cells : Array[@engine.CellData],
  edge_id : Int32,
) -> (Int32, Int32, @engine.EdgeOptions)? {
  for cell in cells {
    match cell {
      @engine.CellData::Edge(edge) =>
        if edge.cell.id == edge_id {
          return Some((edge.source, edge.target, edge.options))
        }
      _ => ()
    }
  }
  None
}

///|
pub struct BrowserRuntime {
  adapter : @engine.QuiverUiAdapter
  mut selected_ids : Array[Int32]
}

///|
pub fn BrowserRuntime::new() -> BrowserRuntime {
  { adapter: @engine.ffi_adapter_new(), selected_ids: [], }
}

///|
pub fn BrowserRuntime::reset(self : BrowserRuntime) -> Unit {
  @engine.ffi_adapter_reset(self.adapter)
  self.selected_ids = []
}

///|
pub fn BrowserRuntime::set_selection(
  self : BrowserRuntime,
  selected_ids : Array[Int32],
) -> Unit {
  self.selected_ids = selected_ids.copy()
}

///|
pub fn BrowserRuntime::selection(self : BrowserRuntime) -> Array[Int32] {
  self.selected_ids.copy()
}

///|
pub fn BrowserRuntime::add_vertex(
  self : BrowserRuntime,
  label : String,
  x : Int32,
  y : Int32,
  label_colour~ : @engine.Colour = @engine.Colour::black(),
) -> Int32 {
  let id = @engine.ffi_adapter_add_vertex(
    self.adapter,
    label,
    x,
    y,
    label_colour~,
  )
  self.selected_ids = [id]
  id
}

///|
pub fn BrowserRuntime::add_edge(
  self : BrowserRuntime,
  source_id : Int32,
  target_id : Int32,
  label~ : String = "",
  options~ : @engine.EdgeOptions = @engine.EdgeOptions::at_level(1),
  label_colour~ : @engine.Colour = @engine.Colour::black(),
) -> Int32 {
  let id = @engine.ffi_adapter_add_edge(
    self.adapter,
    source_id,
    target_id,
    label~,
    options~,
    label_colour~,
  )
  self.selected_ids = [id]
  id
}

///|
pub fn BrowserRuntime::add_vertex_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  let result_json = @engine.ffi_adapter_add_vertex_json(
    self.adapter,
    input_json,
  )
  self.selected_ids = [browser_parse_added_id(result_json)]
  result_json
}

///|
pub fn BrowserRuntime::add_edge_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  let result_json = @engine.ffi_adapter_add_edge_json(self.adapter, input_json)
  self.selected_ids = [browser_parse_added_id(result_json)]
  result_json
}

///|
pub fn BrowserRuntime::set_label(
  self : BrowserRuntime,
  cell_id : Int32,
  label : String,
) -> Bool {
  @engine.ffi_adapter_set_cell_label(self.adapter, cell_id, label)
}

///|
pub fn BrowserRuntime::set_label_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  @engine.ffi_adapter_set_cell_label_json(self.adapter, input_json)
}

///|
pub fn BrowserRuntime::set_label_colour(
  self : BrowserRuntime,
  cell_id : Int32,
  label_colour : @engine.Colour,
) -> Bool {
  @engine.ffi_adapter_set_cell_label_colour(self.adapter, cell_id, label_colour)
}

///|
pub fn BrowserRuntime::set_label_colour_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  @engine.ffi_adapter_set_cell_label_colour_json(self.adapter, input_json)
}

///|
pub fn BrowserRuntime::move_vertex(
  self : BrowserRuntime,
  vertex_id : Int32,
  x : Int32,
  y : Int32,
) -> Bool {
  @engine.ffi_adapter_move_vertex(self.adapter, vertex_id, x, y)
}

///|
pub fn BrowserRuntime::move_vertex_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  @engine.ffi_adapter_move_vertex_json(self.adapter, input_json)
}

///|
pub fn BrowserRuntime::set_edge_options(
  self : BrowserRuntime,
  edge_id : Int32,
  options : @engine.EdgeOptions,
) -> Bool {
  @engine.ffi_adapter_set_edge_options(self.adapter, edge_id, options)
}

///|
pub fn BrowserRuntime::set_edge_options_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  @engine.ffi_adapter_set_edge_options_json(self.adapter, input_json)
}

///|
pub fn BrowserRuntime::patch_edge_options(
  self : BrowserRuntime,
  edge_id : Int32,
  options_patch : Map[String, Json],
) -> Bool raise {
  let mut current : @engine.Edge? = None
  for cell in self.all_cells() {
    match cell {
      @engine.CellData::Edge(edge) =>
        if edge.cell.id == edge_id {
          current = Some(edge)
        }
      _ => ()
    }
  }

  match current {
    Some(edge) => {
      let patched_options = runtime_patch_edge_options_from_map(
        edge.options,
        options_patch,
      )
      self.set_edge_options(edge_id, patched_options)
    }
    None => false
  }
}

///|
pub fn BrowserRuntime::patch_edge_options_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  let (edge_id, options_patch) = runtime_patch_edge_options_input_from_json(
    input_json,
  )
  Json::object({
    "ok": Json::boolean(self.patch_edge_options(edge_id, options_patch)),
    "payload": Json::string(self.export_payload()),
  }).stringify()
}

///|
pub fn BrowserRuntime::set_edge_label_alignment(
  self : BrowserRuntime,
  edge_id : Int32,
  label_alignment : String,
) -> Bool {
  @engine.ffi_adapter_set_edge_label_alignment(
    self.adapter,
    edge_id,
    label_alignment,
  )
}

///|
pub fn BrowserRuntime::set_edge_label_alignment_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  @engine.ffi_adapter_set_edge_label_alignment_json(self.adapter, input_json)
}

///|
pub fn BrowserRuntime::set_edge_label_position(
  self : BrowserRuntime,
  edge_id : Int32,
  label_position : Int32,
) -> Bool {
  @engine.ffi_adapter_set_edge_label_position(
    self.adapter,
    edge_id,
    label_position,
  )
}

///|
pub fn BrowserRuntime::set_edge_label_position_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  @engine.ffi_adapter_set_edge_label_position_json(self.adapter, input_json)
}

///|
pub fn BrowserRuntime::set_edge_offset(
  self : BrowserRuntime,
  edge_id : Int32,
  offset : Int32,
) -> Bool {
  @engine.ffi_adapter_set_edge_offset(self.adapter, edge_id, offset)
}

///|
pub fn BrowserRuntime::set_edge_offset_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  @engine.ffi_adapter_set_edge_offset_json(self.adapter, input_json)
}

///|
pub fn BrowserRuntime::set_edge_curve(
  self : BrowserRuntime,
  edge_id : Int32,
  curve : Int32,
) -> Bool {
  @engine.ffi_adapter_set_edge_curve(self.adapter, edge_id, curve)
}

///|
pub fn BrowserRuntime::set_edge_curve_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  @engine.ffi_adapter_set_edge_curve_json(self.adapter, input_json)
}

///|
pub fn BrowserRuntime::set_edge_shorten(
  self : BrowserRuntime,
  edge_id : Int32,
  shorten_source : Int32,
  shorten_target : Int32,
) -> Bool {
  @engine.ffi_adapter_set_edge_shorten(
    self.adapter,
    edge_id,
    shorten_source,
    shorten_target,
  )
}

///|
pub fn BrowserRuntime::set_edge_shorten_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  @engine.ffi_adapter_set_edge_shorten_json(self.adapter, input_json)
}

///|
pub fn BrowserRuntime::flip_edge(
  self : BrowserRuntime,
  edge_id : Int32,
  flip_arrow : Bool,
) -> Bool {
  match runtime_find_edge(self.all_cells(), edge_id) {
    Some((source_id, target_id, options)) => {
      let is_loop = source_id == target_id
      let next_options = runtime_flip_options(options, is_loop, flip_arrow)
      self.set_edge_options(edge_id, next_options)
    }
    None => false
  }
}

///|
pub fn BrowserRuntime::flip_edge_labels(
  self : BrowserRuntime,
  edge_id : Int32,
) -> Bool {
  self.flip_edge(edge_id, false)
}

///|
pub fn BrowserRuntime::reverse_edge(
  self : BrowserRuntime,
  edge_id : Int32,
) -> Bool {
  match runtime_find_edge(self.all_cells(), edge_id) {
    Some((source_id, target_id, options)) => {
      let is_loop = source_id == target_id
      let mut next_options = options
      if is_loop {
        next_options = next_options.with_angle(
          runtime_reverse_loop_angle(next_options.angle),
        )
      }
      next_options = runtime_flip_options(next_options, is_loop, true)
      if !self.reconnect_edge(edge_id, target_id, source_id) {
        return false
      }
      self.set_edge_options(edge_id, next_options)
    }
    None => false
  }
}

///|
pub fn BrowserRuntime::flip_edge_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  let edge_id = runtime_edge_id_input_from_json(input_json)
  Json::object({
    "ok": Json::boolean(self.flip_edge(edge_id, true)),
    "payload": Json::string(self.export_payload()),
  }).stringify()
}

///|
pub fn BrowserRuntime::flip_edge_labels_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  let edge_id = runtime_edge_id_input_from_json(input_json)
  Json::object({
    "ok": Json::boolean(self.flip_edge_labels(edge_id)),
    "payload": Json::string(self.export_payload()),
  }).stringify()
}

///|
pub fn BrowserRuntime::reverse_edge_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  let edge_id = runtime_edge_id_input_from_json(input_json)
  Json::object({
    "ok": Json::boolean(self.reverse_edge(edge_id)),
    "payload": Json::string(self.export_payload()),
  }).stringify()
}

///|
pub fn BrowserRuntime::reconnect_edge(
  self : BrowserRuntime,
  edge_id : Int32,
  source_id : Int32,
  target_id : Int32,
) -> Bool {
  @engine.ffi_adapter_reconnect_edge(
    self.adapter,
    edge_id,
    source_id,
    target_id,
  )
}

///|
pub fn BrowserRuntime::reconnect_edge_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  @engine.ffi_adapter_reconnect_edge_json(self.adapter, input_json)
}

///|
pub fn BrowserRuntime::apply_mutation_batch(
  self : BrowserRuntime,
  batch : @engine.QuiverUiMutationBatch,
) -> @engine.QuiverUiMutationBatchResult {
  @engine.ffi_adapter_apply_mutation_batch(self.adapter, batch)
}

///|
pub fn BrowserRuntime::apply_mutation_batch_json(
  self : BrowserRuntime,
  batch_json : String,
) -> String raise {
  @engine.ffi_adapter_apply_mutation_batch_json(self.adapter, batch_json)
}

///|
pub fn BrowserRuntime::remove(
  self : BrowserRuntime,
  cell_id : Int32,
  when : Int32,
) -> Array[Int32] {
  let removed = @engine.ffi_adapter_remove(self.adapter, cell_id, when)
  self.selected_ids.retain(id => !browser_contains_id(removed, id))
  removed
}

///|
pub fn BrowserRuntime::remove_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  let result_json = @engine.ffi_adapter_remove_json(self.adapter, input_json)
  let removed_ids = browser_parse_removed_ids(result_json)
  self.selected_ids.retain(id => !browser_contains_id(removed_ids, id))
  result_json
}

///|
pub fn BrowserRuntime::flush(self : BrowserRuntime, when : Int32) -> Unit {
  @engine.ffi_adapter_flush(self.adapter, when)
}

///|
pub fn BrowserRuntime::flush_json(
  self : BrowserRuntime,
  input_json : String,
) -> String raise {
  @engine.ffi_adapter_flush_json(self.adapter, input_json)
}

///|
pub fn BrowserRuntime::all_cell_ids(self : BrowserRuntime) -> Array[Int32] {
  @engine.ffi_adapter_all_cell_ids(self.adapter)
}

///|
pub fn BrowserRuntime::all_cells(
  self : BrowserRuntime,
) -> Array[@engine.CellData] {
  @engine.ffi_adapter_all_cells(self.adapter)
}

///|
pub fn BrowserRuntime::snapshot(
  self : BrowserRuntime,
) -> @engine.QuiverUiSnapshot {
  @engine.ffi_adapter_snapshot(self.adapter)
}

///|
pub fn BrowserRuntime::snapshot_json(self : BrowserRuntime) -> String {
  @engine.ffi_adapter_snapshot_json(self.adapter)
}

///|
pub fn BrowserRuntime::selection_summary_json(
  self : BrowserRuntime,
  roots : Array[Int32],
) -> String {
  @engine.ffi_adapter_selection_summary_json(self.adapter, roots)
}

///|
pub fn BrowserRuntime::selection_panel_state_json(
  self : BrowserRuntime,
  selected_ids : Array[Int32],
) -> String {
  @engine.ffi_adapter_selection_panel_state_json(self.adapter, selected_ids)
}

///|
pub fn BrowserRuntime::selection_toolbar_state_json(
  self : BrowserRuntime,
  selected_ids : Array[Int32],
) -> String {
  @engine.ffi_adapter_selection_toolbar_state_json(self.adapter, selected_ids)
}

///|
pub fn BrowserRuntime::dependencies_of(
  self : BrowserRuntime,
  cell_id : Int32,
) -> Array[Int32] {
  @engine.ffi_adapter_dependencies_of(self.adapter, cell_id)
}

///|
pub fn BrowserRuntime::reverse_dependencies_of(
  self : BrowserRuntime,
  cell_id : Int32,
) -> Array[Int32] {
  @engine.ffi_adapter_reverse_dependencies_of(self.adapter, cell_id)
}

///|
pub fn BrowserRuntime::transitive_dependencies(
  self : BrowserRuntime,
  roots : Array[Int32],
  exclude_roots~ : Bool = false,
) -> Array[Int32] {
  @engine.ffi_adapter_transitive_dependencies(
    self.adapter,
    roots,
    exclude_roots~,
  )
}

///|
pub fn BrowserRuntime::transitive_reverse_dependencies(
  self : BrowserRuntime,
  roots : Array[Int32],
) -> Array[Int32] {
  @engine.ffi_adapter_transitive_reverse_dependencies(self.adapter, roots)
}

///|
pub fn BrowserRuntime::preview_reconnect_plan(
  self : BrowserRuntime,
  edge_id : Int32,
  source_id : Int32,
  target_id : Int32,
) -> @engine.QuiverReconnectPreviewPlan? {
  @engine.ffi_adapter_preview_reconnect_plan(
    self.adapter,
    edge_id,
    source_id,
    target_id,
  )
}

///|
pub fn BrowserRuntime::preview_reconnect_plan_json(
  self : BrowserRuntime,
  edge_id : Int32,
  source_id : Int32,
  target_id : Int32,
) -> String {
  match self.preview_reconnect_plan(edge_id, source_id, target_id) {
    Some(plan) => runtime_preview_reconnect_plan_json(plan).stringify()
    None => Json::null().stringify()
  }
}

///|
pub fn BrowserRuntime::suggest_edge_options(
  self : BrowserRuntime,
  source_id : Int32,
  target_id : Int32,
  default_label_alignment~ : String = "left",
) -> @engine.EdgeOptions? {
  @engine.ffi_adapter_suggest_edge_options(
    self.adapter,
    source_id,
    target_id,
    default_label_alignment~,
  )
}

///|
pub fn BrowserRuntime::suggest_edge_options_json(
  self : BrowserRuntime,
  source_id : Int32,
  target_id : Int32,
  default_label_alignment~ : String = "left",
) -> String {
  match
    self.suggest_edge_options(source_id, target_id, default_label_alignment~) {
    Some(options) => runtime_edge_options_json(options).stringify()
    None => Json::null().stringify()
  }
}

///|
pub fn BrowserRuntime::connected_components(
  self : BrowserRuntime,
  roots : Array[Int32],
) -> Array[Int32] {
  @engine.ffi_adapter_connected_components(self.adapter, roots)
}

///|
pub fn BrowserRuntime::export_payload(self : BrowserRuntime) -> String {
  @engine.ffi_adapter_export_base64(self.adapter)
}

///|
pub fn BrowserRuntime::export_selection(
  self : BrowserRuntime,
  include_dependencies~ : Bool = true,
  selected_ids? : Array[Int32],
) -> String {
  @engine.ffi_adapter_export_base64_selection(
    self.adapter,
    selected_ids.unwrap_or(self.selected_ids),
    include_dependencies~,
  )
}

///|
pub fn BrowserRuntime::render_tikz(self : BrowserRuntime) -> String {
  @engine.ffi_adapter_export_tikz_cd(self.adapter).data
}

///|
pub fn BrowserRuntime::render_tikz_json(
  self : BrowserRuntime,
  settings~ : @engine.TikzCdExportSettings = @engine.TikzCdExportSettings::default(),
  options~ : @engine.TikzCdExportOptions = @engine.TikzCdExportOptions::default(),
  definitions~ : @engine.TikzCdExportDefinitions = @engine.TikzCdExportDefinitions::default(),
) -> String {
  @engine.ffi_adapter_export_tikz_cd_json(
    self.adapter,
    settings~,
    options~,
    definitions~,
  )
}

///|
pub fn BrowserRuntime::render_fletcher(
  self : BrowserRuntime,
  settings~ : @engine.FletcherExportSettings = @engine.FletcherExportSettings::default(),
  options~ : @engine.FletcherExportOptions = @engine.FletcherExportOptions::default(),
) -> String {
  @engine.ffi_adapter_export_fletcher(self.adapter, settings~, options~)
}

///|
pub fn BrowserRuntime::render_html_embed(
  self : BrowserRuntime,
  settings : @engine.HtmlEmbedExportSettings,
  options~ : @engine.HtmlEmbedExportOptions = @engine.HtmlEmbedExportOptions::default(),
) -> String {
  @engine.ffi_adapter_export_html_embed(self.adapter, settings, options~)
}

///|
pub fn BrowserRuntime::import_payload(
  self : BrowserRuntime,
  payload : String,
) -> String raise {
  let normalised = @engine.ffi_adapter_import_base64(self.adapter, payload)
  self.selected_ids = []
  normalised
}

///|
pub fn BrowserRuntime::import_share_url(
  self : BrowserRuntime,
  input : String,
  default_renderer~ : String = "canvas",
) -> @engine.QuiverUiImportResult raise {
  let imported = @engine.ffi_adapter_import_share_url(
    self.adapter,
    input,
    default_renderer~,
  )
  if imported.ok {
    self.selected_ids = []
  }
  imported
}

///|
pub fn BrowserRuntime::import_share_url_json(
  self : BrowserRuntime,
  input : String,
  default_renderer~ : String = "canvas",
) -> String raise {
  self.import_share_url(input, default_renderer~).to_json_string()
}

///|
pub fn BrowserRuntime::import_share_text(
  self : BrowserRuntime,
  input : String,
  default_renderer~ : String = "canvas",
) -> @engine.QuiverUiImportResult raise {
  let imported = @engine.ffi_adapter_import_share_text(
    self.adapter,
    input,
    default_renderer~,
  )
  if imported.ok {
    self.selected_ids = []
  }
  imported
}

///|
pub fn BrowserRuntime::import_share_text_json(
  self : BrowserRuntime,
  input : String,
  default_renderer~ : String = "canvas",
) -> String raise {
  self.import_share_text(input, default_renderer~).to_json_string()
}

///|
pub fn BrowserRuntime::import_text_auto(
  self : BrowserRuntime,
  input : String,
  default_renderer~ : String = "canvas",
) -> @engine.QuiverUiImportResult raise {
  let imported = @engine.ffi_adapter_import_text_auto(
    self.adapter,
    input,
    default_renderer~,
  )
  if imported.ok {
    self.selected_ids = []
  }
  imported
}

///|
pub fn BrowserRuntime::import_text_auto_json(
  self : BrowserRuntime,
  input : String,
  default_renderer~ : String = "canvas",
) -> String raise {
  self.import_text_auto(input, default_renderer~).to_json_string()
}

///|
pub fn BrowserRuntime::import_tikz_cd(
  self : BrowserRuntime,
  input : String,
  default_renderer~ : String = "canvas",
) -> @engine.QuiverUiImportResult {
  let imported = @engine.ffi_adapter_import_tikz_cd(
    self.adapter,
    input,
    default_renderer~,
  )
  if imported.ok {
    self.selected_ids = []
  }
  imported
}

///|
pub fn BrowserRuntime::import_tikz_cd_json(
  self : BrowserRuntime,
  input : String,
  default_renderer~ : String = "canvas",
) -> String {
  self.import_tikz_cd(input, default_renderer~).to_json_string()
}

///|
pub fn BrowserRuntime::import_fletcher(
  self : BrowserRuntime,
  input : String,
  default_renderer~ : String = "canvas",
) -> @engine.QuiverUiImportResult raise {
  let imported = @engine.ffi_adapter_import_fletcher(
    self.adapter,
    input,
    default_renderer~,
  )
  if imported.ok {
    self.selected_ids = []
  }
  imported
}

///|
pub fn BrowserRuntime::import_fletcher_json(
  self : BrowserRuntime,
  input : String,
  default_renderer~ : String = "canvas",
) -> String raise {
  self.import_fletcher(input, default_renderer~).to_json_string()
}

///|
pub fn BrowserRuntime::import_html_embed(
  self : BrowserRuntime,
  input : String,
  default_renderer~ : String = "canvas",
) -> @engine.QuiverUiImportResult raise {
  let imported = @engine.ffi_adapter_import_html_embed(
    self.adapter,
    input,
    default_renderer~,
  )
  if imported.ok {
    self.selected_ids = []
  }
  imported
}

///|
pub fn BrowserRuntime::import_html_embed_json(
  self : BrowserRuntime,
  input : String,
  default_renderer~ : String = "canvas",
) -> String raise {
  self.import_html_embed(input, default_renderer~).to_json_string()
}

///|
pub fn BrowserRuntime::paste_selection(
  self : BrowserRuntime,
  payload : String,
  origin_x : Int32,
  origin_y : Int32,
  start_id~ : Int32 = 1,
) -> @engine.QuiverUiSelectionImportResult raise {
  @engine.ffi_adapter_paste_base64_selection(
    self.adapter,
    payload,
    origin_x,
    origin_y,
    start_id~,
  )
}

///|
pub fn BrowserRuntime::paste_selection_json(
  self : BrowserRuntime,
  payload : String,
  origin_x : Int32,
  origin_y : Int32,
  start_id~ : Int32 = 1,
) -> String raise {
  self.paste_selection(payload, origin_x, origin_y, start_id~).to_json_string()
}

///|
pub fn BrowserRuntime::dispatch_json(
  self : BrowserRuntime,
  action_json : String,
) -> String raise {
  let root : Map[String, Json] = @json.from_json(@json.parse(action_json))
  let action = runtime_dispatch_action_name(root)
  let input_json = runtime_dispatch_input_json(root)

  let mut ok = true
  let mut result : Json = Json::null()
  let mut error : String? = None

  match action {
    "add_vertex_json" => result = @json.parse(self.add_vertex_json(input_json))
    "add_edge_json" => result = @json.parse(self.add_edge_json(input_json))
    "set_label_json" => result = @json.parse(self.set_label_json(input_json))
    "set_label_colour_json" =>
      result = @json.parse(self.set_label_colour_json(input_json))
    "move_vertex_json" =>
      result = @json.parse(self.move_vertex_json(input_json))
    "set_edge_options_json" =>
      result = @json.parse(self.set_edge_options_json(input_json))
    "patch_edge_options_json" =>
      result = @json.parse(self.patch_edge_options_json(input_json))
    "set_edge_label_alignment_json" =>
      result = @json.parse(self.set_edge_label_alignment_json(input_json))
    "set_edge_label_position_json" =>
      result = @json.parse(self.set_edge_label_position_json(input_json))
    "set_edge_offset_json" =>
      result = @json.parse(self.set_edge_offset_json(input_json))
    "set_edge_curve_json" =>
      result = @json.parse(self.set_edge_curve_json(input_json))
    "set_edge_shorten_json" =>
      result = @json.parse(self.set_edge_shorten_json(input_json))
    "reverse_edge_json" =>
      result = @json.parse(self.reverse_edge_json(input_json))
    "flip_edge_json" => result = @json.parse(self.flip_edge_json(input_json))
    "flip_edge_labels_json" =>
      result = @json.parse(self.flip_edge_labels_json(input_json))
    "reconnect_edge_json" =>
      result = @json.parse(self.reconnect_edge_json(input_json))
    "remove_json" => result = @json.parse(self.remove_json(input_json))
    "flush_json" => result = @json.parse(self.flush_json(input_json))
    "reset" => {
      self.reset()
      result = Json::object({})
    }
    "apply_mutation_batch_json" =>
      result = @json.parse(self.apply_mutation_batch_json(input_json))
    "import_payload" => {
      let payload = runtime_dispatch_payload_input(root)
      result = Json::string(self.import_payload(payload))
    }
    "import_text_auto_json" => {
      let raw_input = runtime_dispatch_raw_input(root)
      let default_renderer = match
        runtime_dispatch_optional_string(root, "default_renderer") {
        Some(value) => value
        None => "canvas"
      }
      result = @json.parse(
        self.import_text_auto_json(raw_input, default_renderer~),
      )
    }
    "import_share_url_json" => {
      let raw_input = runtime_dispatch_raw_input(root)
      let default_renderer = match
        runtime_dispatch_optional_string(root, "default_renderer") {
        Some(value) => value
        None => "canvas"
      }
      result = @json.parse(
        self.import_share_url_json(raw_input, default_renderer~),
      )
    }
    "import_share_text_json" => {
      let raw_input = runtime_dispatch_raw_input(root)
      let default_renderer = match
        runtime_dispatch_optional_string(root, "default_renderer") {
        Some(value) => value
        None => "canvas"
      }
      result = @json.parse(
        self.import_share_text_json(raw_input, default_renderer~),
      )
    }
    "import_tikz_cd_json" => {
      let raw_input = runtime_dispatch_raw_input(root)
      let default_renderer = match
        runtime_dispatch_optional_string(root, "default_renderer") {
        Some(value) => value
        None => "canvas"
      }
      result = @json.parse(
        self.import_tikz_cd_json(raw_input, default_renderer~),
      )
    }
    "import_fletcher_json" => {
      let raw_input = runtime_dispatch_raw_input(root)
      let default_renderer = match
        runtime_dispatch_optional_string(root, "default_renderer") {
        Some(value) => value
        None => "canvas"
      }
      result = @json.parse(
        self.import_fletcher_json(raw_input, default_renderer~),
      )
    }
    "import_html_embed_json" => {
      let raw_input = runtime_dispatch_raw_input(root)
      let default_renderer = match
        runtime_dispatch_optional_string(root, "default_renderer") {
        Some(value) => value
        None => "canvas"
      }
      result = @json.parse(
        self.import_html_embed_json(raw_input, default_renderer~),
      )
    }
    "paste_selection_json" => {
      let input : Map[String, Json] = @json.from_json(
        browser_json_required_field(root, "input"),
      )
      let payload : String = @json.from_json(
        browser_json_required_field(input, "payload"),
      )
      let origin_x : Int32 = @json.from_json(
        browser_json_required_field(input, "origin_x"),
      )
      let origin_y : Int32 = @json.from_json(
        browser_json_required_field(input, "origin_y"),
      )
      let start_id : Int32 = match input.get("start_id") {
        Some(value) => @json.from_json(value)
        None => 1
      }
      result = @json.parse(
        self.paste_selection_json(payload, origin_x, origin_y, start_id~),
      )
    }
    "set_selection" => {
      let selected_ids : Array[Int32] = match root.get("input") {
        Some(value) => @json.from_json(value)
        None => []
      }
      self.set_selection(selected_ids)
      result = browser_int_array_json(self.selection())
    }
    "selection" => result = browser_int_array_json(self.selection())
    "snapshot_json" => result = @json.parse(self.snapshot_json())
    "all_cells_json" =>
      result = @json.parse(
        runtime_cell_data_array_json_string(self.all_cells()),
      )
    "all_cell_ids_json" =>
      result = @json.parse(browser_int_array_json_string(self.all_cell_ids()))
    "selection_summary_json" => {
      let input = runtime_dispatch_input_object(root)
      let roots : Array[Int32] = @json.from_json(
        browser_json_required_field(input, "roots"),
      )
      result = @json.parse(self.selection_summary_json(roots))
    }
    "selection_panel_state_json" => {
      let input = runtime_dispatch_input_object(root)
      let selected_ids : Array[Int32] = @json.from_json(
        browser_json_required_field(input, "selected_ids"),
      )
      result = @json.parse(self.selection_panel_state_json(selected_ids))
    }
    "selection_toolbar_state_json" => {
      let input = runtime_dispatch_input_object(root)
      let selected_ids : Array[Int32] = @json.from_json(
        browser_json_required_field(input, "selected_ids"),
      )
      result = @json.parse(self.selection_toolbar_state_json(selected_ids))
    }
    "dependencies_of_json" => {
      let input = runtime_dispatch_input_object(root)
      let cell_id : Int32 = @json.from_json(
        browser_json_required_field(input, "cell_id"),
      )
      result = browser_int_array_json(self.dependencies_of(cell_id))
    }
    "reverse_dependencies_of_json" => {
      let input = runtime_dispatch_input_object(root)
      let cell_id : Int32 = @json.from_json(
        browser_json_required_field(input, "cell_id"),
      )
      result = browser_int_array_json(self.reverse_dependencies_of(cell_id))
    }
    "transitive_dependencies_json" => {
      let input = runtime_dispatch_input_object(root)
      let roots : Array[Int32] = @json.from_json(
        browser_json_required_field(input, "roots"),
      )
      let exclude_roots = runtime_dispatch_bool_from_object(
        input, "exclude_roots", false,
      )
      result = browser_int_array_json(
        self.transitive_dependencies(roots, exclude_roots~),
      )
    }
    "transitive_reverse_dependencies_json" => {
      let input = runtime_dispatch_input_object(root)
      let roots : Array[Int32] = @json.from_json(
        browser_json_required_field(input, "roots"),
      )
      result = browser_int_array_json(
        self.transitive_reverse_dependencies(roots),
      )
    }
    "preview_reconnect_plan_json" => {
      let input = runtime_dispatch_input_object(root)
      let edge_id : Int32 = @json.from_json(
        browser_json_required_field(input, "edge_id"),
      )
      let source_id : Int32 = @json.from_json(
        browser_json_required_field(input, "source_id"),
      )
      let target_id : Int32 = @json.from_json(
        browser_json_required_field(input, "target_id"),
      )
      result = @json.parse(
        self.preview_reconnect_plan_json(edge_id, source_id, target_id),
      )
    }
    "suggest_edge_options_json" => {
      let input = runtime_dispatch_input_object(root)
      let source_id : Int32 = @json.from_json(
        browser_json_required_field(input, "source_id"),
      )
      let target_id : Int32 = @json.from_json(
        browser_json_required_field(input, "target_id"),
      )
      let default_label_alignment = match
        runtime_dispatch_optional_string(input, "default_label_alignment") {
        Some(value) => value
        None => "left"
      }
      result = @json.parse(
        self.suggest_edge_options_json(
          source_id,
          target_id,
          default_label_alignment~,
        ),
      )
    }
    "connected_components_json" => {
      let input = runtime_dispatch_input_object(root)
      let roots : Array[Int32] = @json.from_json(
        browser_json_required_field(input, "roots"),
      )
      result = browser_int_array_json(self.connected_components(roots))
    }
    "render_tikz_json" => {
      let input = runtime_dispatch_input_object_or_empty(root)
      let settings = runtime_dispatch_tikz_settings_from_input(input)
      let options = runtime_dispatch_tikz_options_from_input(input)
      let definitions = runtime_dispatch_tikz_definitions_from_input(input)
      result = @json.parse(
        self.render_tikz_json(settings~, options~, definitions~),
      )
    }
    "render_fletcher" => {
      let input = runtime_dispatch_input_object_or_empty(root)
      let settings = runtime_dispatch_fletcher_settings_from_input(input)
      let options = runtime_dispatch_fletcher_options_from_input(input)
      let exported = self.adapter.quiver.export_fletcher_result(settings~, options~)
      result = if runtime_dispatch_optional_bool(input, "include_metadata") != Some(true) {
        Json::string(exported.data)
      } else {
        Json::object({
          "data": Json::string(exported.data),
          "incompatibilities": Json::array(
            exported.metadata.fletcher_incompatibilities.map(Json::string),
          ),
        })
      }
    }
    "render_html_embed" => {
      let input = runtime_dispatch_input_object_or_empty(root)
      let options = runtime_dispatch_html_options_from_input(input)
      let settings = runtime_dispatch_html_settings_from_input(input, options)
      result = Json::string(self.render_html_embed(settings, options~))
    }
    "render_tikz" => result = Json::string(self.render_tikz())
    "export_payload" => result = Json::string(self.export_payload())
    "export_selection" => {
      let input = runtime_dispatch_input_object_or_empty(root)
      let include_dependencies = match
        runtime_dispatch_optional_bool(input, "include_dependencies") {
        Some(value) => value
        None =>
          match runtime_dispatch_optional_bool(root, "include_dependencies") {
            Some(value) => value
            None => true
          }
      }
      let selected_ids = match input.get("selected_ids") {
        Some(raw) => Some(@json.from_json(raw))
        None => None
      }
      result = Json::string(
        self.export_selection(include_dependencies~, selected_ids?),
      )
    }
    _ => {
      ok = false
      error = Some(["unknown runtime dispatch action: ", action].join(""))
    }
  }

  if ok && runtime_is_import_action(action) {
    match runtime_import_result_failure_message(result) {
      Some(message) => {
        ok = false
        error = Some(message)
      }
      None => ()
    }
  }

  Json::object({
    "ok": Json::boolean(ok),
    "action": Json::string(action),
    "result": result,
    "payload": Json::string(self.export_payload()),
    "selection": browser_int_array_json(self.selection()),
    "error": match error {
      Some(message) => Json::string(message)
      None => Json::null()
    },
  }).stringify()
}

///|
pub fn BrowserRuntime::dispatch_many_json(
  self : BrowserRuntime,
  batch_json : String,
) -> String raise {
  let (actions, stop_on_error) = runtime_dispatch_many_input(batch_json)
  let results : Array[Json] = []
  let mut ok = true
  let mut processed = 0

  for action in actions {
    let result_json = self.dispatch_json(
      runtime_dispatch_action_json_string(action),
    )
    let result = @json.parse(result_json)
    let result_ok = runtime_dispatch_result_ok(result)
    if !result_ok {
      ok = false
    }
    results.push(result)
    processed = processed + 1
    if stop_on_error && !result_ok {
      break
    }
  }

  Json::object({
    "ok": Json::boolean(ok),
    "processed": Json::number(processed.to_double()),
    "results": Json::array(results),
    "payload": Json::string(self.export_payload()),
    "selection": browser_int_array_json(self.selection()),
    "error": Json::null(),
  }).stringify()
}

///|
pub fn BrowserRuntime::dispatch_json_safe(
  self : BrowserRuntime,
  action_json : String,
) -> String {
  try self.dispatch_json(action_json) catch {
    error =>
      runtime_dispatch_safe_error_json(
        runtime_dispatch_action_hint(action_json),
        error.to_string(),
        self.export_payload(),
        self.selection(),
      )
  }
}

///|
pub fn BrowserRuntime::dispatch_many_json_safe(
  self : BrowserRuntime,
  batch_json : String,
) -> String {
  try self.dispatch_many_json(batch_json) catch {
    error =>
      runtime_dispatch_many_safe_error_json(
        error.to_string(),
        self.export_payload(),
        self.selection(),
      )
  }
}

///|
pub fn ffi_runtime_new() -> BrowserRuntime {
  BrowserRuntime::new()
}

///|
pub fn ffi_runtime_dispatch_json_safe(
  runtime : BrowserRuntime,
  action_json : String,
) -> String {
  runtime.dispatch_json_safe(action_json)
}
