///|
fn has_string(values : Array[String], target : String) -> Bool {
  for value in values {
    if value == target {
      return true
    }
  }
  false
}

///|
fn has_dependency_reason(
  metadata : @engine.TikzCdExportMetadata,
  package_name : String,
  reason : String,
) -> Bool {
  match metadata.dependencies.get(package_name) {
    Some(reasons) => reasons.contains(reason)
    None => false
  }
}

///|
fn tikz_test_find_vertex_id_by_label(quiver : @engine.Quiver, label : String) -> Int32? {
  for cell in quiver.all_cells() {
    match cell {
      @engine.CellData::Vertex(vertex) =>
        if vertex.cell.label == label {
          return Some(vertex.cell.id)
        }
      _ => ()
    }
  }
  None
}

///|
fn tikz_test_find_edge_by_vertex_labels(
  quiver : @engine.Quiver,
  source_label : String,
  target_label : String,
) -> @engine.Edge? {
  let source_id = match
    tikz_test_find_vertex_id_by_label(quiver, source_label) {
    Some(value) => value
    None => return None
  }
  let target_id = match
    tikz_test_find_vertex_id_by_label(quiver, target_label) {
    Some(value) => value
    None => return None
  }

  for cell in quiver.all_cells() {
    match cell {
      @engine.CellData::Edge(edge) =>
        if edge.source == source_id && edge.target == target_id {
          return Some(edge)
        }
      _ => ()
    }
  }
  None
}

///|
priv struct TikzTestImportSuccess {
  quiver : @engine.Quiver
  macro_url : String?
  renderer : String?
  embed : Bool
}

///|
fn tikz_test_import_success(
  input : String,
  default_renderer~ : String = "canvas",
) -> TikzTestImportSuccess {
  let imported = @engine.Quiver::try_import_tikz_cd_result(input, default_renderer~)
  if !imported.ok {
    match imported.error {
      Some(error) => abort(error.message)
      None => abort("expected tikz import success")
    }
  }
  let quiver = match imported.quiver {
    Some(value) => value
    None => abort("expected imported quiver")
  }
  {
    quiver,
    macro_url: imported.macro_url,
    renderer: imported.renderer,
    embed: imported.embed,
  }
}

///|
fn tikz_test_import_quiver(
  input : String,
  default_renderer~ : String = "canvas",
) -> @engine.Quiver {
  tikz_test_import_success(input, default_renderer~).quiver
}

///|
fn tikz_test_assert_import_failure(
  input : String,
  context~ : String = "",
) -> Unit {
  let message_prefix = if context == "" {
    ""
  } else {
    ["[", context, "] "].join("")
  }
  let imported = @engine.Quiver::try_import_tikz_cd_result(input)
  if imported.ok {
    abort([message_prefix, "expected import failure"].join(""))
  }
  if imported.quiver is Some(_) {
    abort([message_prefix, "expected no imported quiver on failure"].join(""))
  }
  if imported.macro_url is Some(_) {
    abort([message_prefix, "expected no macro_url on failure"].join(""))
  }
  if imported.renderer is Some(_) {
    abort([message_prefix, "expected no renderer on failure"].join(""))
  }
  if imported.embed {
    abort([message_prefix, "expected embed=false on failure"].join(""))
  }
  match imported.error {
    Some(error) => {
      if error.kind == "" {
        abort([message_prefix, "expected non-empty error kind"].join(""))
      }
      if error.message == "" {
        abort([message_prefix, "expected non-empty error message"].join(""))
      }
    }
    None => abort([message_prefix, "expected import error"].join(""))
  }
}

///|
fn tikz_parser_corpus_engine_context(
  parser_case : @engine.TikzParserCorpusManifestCase,
) -> String {
  match parser_case.engine_context {
    Some(context) => context
    None => ["parser corpus case: ", parser_case.id].join("")
  }
}

///|
test "tikz-cd export basic vertex grid and arrow" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))
  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(3, "f", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black()),
    ),
  )
  quiver.connect(1, 2, 3)

  let out = quiver.export_tikz_cd()
  inspect(out.contains("\\begin{tikzcd}"), content="true")
  inspect(out.contains("A & B\n\t\\arrow[r, \"f\"]"), content="true")
  inspect(out.contains("\\end{tikzcd}"), content="true")
}

///|
test "tikz-cd export uses sparse vertex matrix without trailing empty columns" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 3, 1)))

  let out = quiver.export_tikz_cd()
  inspect(out.contains("A \\\\\n\t&&& B"), content="true")
  inspect(out.contains("A &  &  & "), content="false")
}

///|
test "tikz-cd export formats complex labels like quiver js" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "[a]", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "\\alpha", 1, 0)))
  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(3, "x\\\\y", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black()),
    ),
  )
  quiver.connect(1, 2, 3)

  let out = quiver.export_tikz_cd()
  inspect(out.contains("{[a]}"), content="true")
  inspect(out.contains("\\alpha"), content="true")
  inspect(out.contains("\\begin{array}{c} x\\\\y \\end{array}"), content="true")
}

///|
test "tikz-cd export metadata records dependencies and incompatibilities" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))

  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(3, "", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black()),
    ),
  )
  quiver.connect(1, 2, 3)

  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(4, "", 3, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black()),
    ),
  )
  quiver.connect(3, 2, 4)

  let options = @engine.EdgeOptions::at_level(1)
    .with_style_tail("hook")
    .with_style_body("bullet solid")
    .with_style_head("epi")
    .with_shorten(10, 0)

  quiver.add(
    @engine.CellData::from_edge(@engine.Edge::new(5, "", 4, 2, options, @engine.Colour::black())),
  )
  quiver.connect(4, 2, 5)

  let result = quiver.export_tikz_cd_result()
  inspect(
    has_string(
      result.metadata.tikz_incompatibilities,
      "double arrows or higher with decorations",
    ),
    content="true",
  )
  inspect(
    has_string(
      result.metadata.tikz_incompatibilities,
      "double arrows or higher with hook tails",
    ),
    content="true",
  )
  inspect(
    has_string(
      result.metadata.tikz_incompatibilities,
      "double arrows or higher with multiple heads",
    ),
    content="true",
  )
  inspect(
    has_dependency_reason(result.metadata, "quiver", "shortened arrows"),
    content="true",
  )
  inspect(
    has_dependency_reason(
      result.metadata,
      "tikz-nfold",
      "triple arrows or higher",
    ),
    content="true",
  )
}

///|
test "tikz-cd export supports non-edge-aligned references via phantom anchors" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))

  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(3, "f", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black()),
    ),
  )
  quiver.connect(1, 2, 3)

  let options = @engine.EdgeOptions::at_level(2).with_edge_alignment_source(false)
  quiver.add(
    @engine.CellData::from_edge(@engine.Edge::new(4, "alpha", 3, 2, options, @engine.Colour::black())),
  )
  quiver.connect(3, 2, 4)

  let out = quiver.export_tikz_cd()
  inspect(out.contains("from=0p, to=1-2"), content="true")
  inspect(
    out.contains(
      "\"\"{name=0p, anchor=center, inner sep=0}, phantom, from=1-1, to=1-2, start anchor=center, end anchor=center",
    ),
    content="true",
  )
}

///|
test "tikz-cd export separates edge and label colours" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))

  let options = @engine.EdgeOptions::at_level(1).with_colour(
    @engine.Colour::new(0, 100, 50, 1.0),
  )
  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(3, "c", 1, 2, options, @engine.Colour::new(240, 100, 50, 1.0)),
    ),
  )
  quiver.connect(1, 2, 3)

  let out = quiver.export_tikz_cd()
  inspect(out.contains("draw=red"), content="true")
  inspect(out.contains("\"c\"{text=blue}"), content="true")
  inspect(
    out.contains("color={rgb,255:red,255;green,0;blue,0}"),
    content="false",
  )
}

///|
test "tikz-cd export uses named colours from definitions" {
  let quiver = @engine.Quiver::new()
  let named = @engine.Colour::new(30, 100, 50, 1.0)
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new(1, "V", 0, 0, named)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))

  let options = @engine.EdgeOptions::at_level(1).with_colour(named)
  quiver.add(
    @engine.CellData::from_edge(@engine.Edge::new(3, "f", 1, 2, options, @engine.Colour::black())),
  )
  quiver.connect(1, 2, 3)

  let definitions = @engine.TikzCdExportDefinitions::default().with_colour(
    "myorange", named,
  )
  let out = quiver.export_tikz_cd(definitions~)
  inspect(out.contains("\\textcolor{myorange}{V}"), content="true")
  inspect(out.contains("draw=myorange"), content="true")
}

///|
test "tikz-cd export sorts edges by source and target position" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(3, "C", 2, 0)))

  // Insert farther edge with smaller id first; output should still place r before rr.
  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(4, "g", 1, 3, @engine.EdgeOptions::at_level(1), @engine.Colour::black()),
    ),
  )
  quiver.connect(1, 3, 4)

  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(5, "f", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black()),
    ),
  )
  quiver.connect(1, 2, 5)

  let out = quiver.export_tikz_cd()
  let f_index = match out.find("\\arrow[r, \"f\"]") {
    Some(index) => index
    None => -1
  }
  let g_index = match out.find("\\arrow[rr, \"g\"]") {
    Some(index) => index
    None => -1
  }
  inspect(f_index >= 0, content="true")
  inspect(g_index > f_index, content="true")
}

///|
test "tikz-cd import wrapper roundtrips from exported text and preserves metadata" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))
  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(3, "f", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black()),
    ),
  )
  quiver.connect(1, 2, 3)

  let options = @engine.TikzCdExportOptions::default()
    .with_share_base_url("https://q.uiver.app")
    .with_renderer("svg")
    .with_macro_url("https://example.com/macros.tex")
  let out = quiver.export_tikz_cd(options~)

  let imported = tikz_test_import_success(out)
  debug_inspect(imported.quiver.all_cell_ids(), content="[1, 2, 3]")
  match imported.renderer {
    Some(value) => inspect(value, content="svg")
    None => abort("expected renderer")
  }
  match imported.macro_url {
    Some(value) => inspect(value, content="https://example.com/macros.tex")
    None => abort("expected macro_url")
  }

  let imported_quiver = tikz_test_import_quiver(out)
  debug_inspect(imported_quiver.all_cell_ids(), content="[1, 2, 3]")
}

///|
test "tikz-cd import wrapper roundtrips exported geometry loops and edge references" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))

  let curved_options = @engine.EdgeOptions::at_level(1)
    .with_offset(2)
    .with_curve(-1)
    .with_shorten(10, 20)
  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(3, "m", 1, 2, curved_options, @engine.Colour::black()),
    ),
  )
  quiver.connect(1, 2, 3)

  let reference_options = @engine.EdgeOptions::at_level(2).with_edge_alignment_source(
    false,
  )
  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(4, "alpha", 3, 2, reference_options, @engine.Colour::black()),
    ),
  )
  quiver.connect(3, 2, 4)

  let loop_options = @engine.EdgeOptions::at_level(1).with_radius(3).with_angle(45)
  quiver.add(
    @engine.CellData::from_edge(@engine.Edge::new(5, "l", 1, 1, loop_options, @engine.Colour::black())),
  )
  quiver.connect(1, 1, 5)

  let out = quiver.export_tikz_cd(
    options=@engine.TikzCdExportOptions::default().with_share_base_url(
      "https://q.uiver.app",
    ),
  )

  let imported = tikz_test_import_success(out)
  debug_inspect(imported.quiver.all_cell_ids(), content="[1, 2, 3, 4, 5]")

  let a_id = match tikz_test_find_vertex_id_by_label(imported.quiver, "A") {
    Some(value) => value
    None => abort("expected vertex A")
  }
  let b_id = match tikz_test_find_vertex_id_by_label(imported.quiver, "B") {
    Some(value) => value
    None => abort("expected vertex B")
  }

  let m_edge = match find_edge_by_label(imported.quiver, "m") {
    Some(edge) => edge
    None => abort("expected edge m")
  }
  inspect(m_edge.source == a_id, content="true")
  inspect(m_edge.target == b_id, content="true")
  inspect(m_edge.options.offset, content="2")
  inspect(m_edge.options.curve, content="-1")
  inspect(m_edge.options.shorten.source, content="10")
  inspect(m_edge.options.shorten.target, content="20")

  let alpha_edge = match
    find_edge_by_label(imported.quiver, "alpha") {
    Some(edge) => edge
    None => abort("expected edge alpha")
  }
  inspect(alpha_edge.source == m_edge.cell.id, content="true")
  inspect(alpha_edge.target == b_id, content="true")
  inspect(alpha_edge.options.level, content="2")
  inspect(alpha_edge.options.edge_alignment.source, content="false")
  inspect(alpha_edge.options.edge_alignment.target, content="true")

  let loop_edge = match find_edge_by_label(imported.quiver, "l") {
    Some(edge) => edge
    None => abort("expected edge l")
  }
  inspect(loop_edge.source == a_id, content="true")
  inspect(loop_edge.target == a_id, content="true")
  inspect(loop_edge.options.radius, content="3")
  inspect(loop_edge.options.angle, content="45")
}

///|
test "tikz-cd import minimal parser supports handwritten matrix and right arrow" {
  let input = [
    "\\begin{tikzcd}\n", "A \\arrow[r, \"f\"] & B\n", "\\end{tikzcd}",
  ].join("")

  let imported = tikz_test_import_success(input)
  inspect(imported.macro_url is None, content="true")
  inspect(imported.renderer is None, content="true")
  inspect(imported.embed, content="false")
  debug_inspect(imported.quiver.all_cell_ids(), content="[1, 2, 3]")

  let source_id = match
    tikz_test_find_vertex_id_by_label(imported.quiver, "A") {
    Some(value) => value
    None => abort("expected vertex A")
  }
  let target_id = match
    tikz_test_find_vertex_id_by_label(imported.quiver, "B") {
    Some(value) => value
    None => abort("expected vertex B")
  }
  match find_edge_by_label(imported.quiver, "f") {
    Some(edge) => {
      inspect(edge.source == source_id, content="true")
      inspect(edge.target == target_id, content="true")
    }
    None => abort("expected edge f")
  }
}

///|
test "tikz-cd try import rejects unknown diagram options" {
  let input = [
    "\\begin{tikzcd}[foo=bar]\n", "A \\arrow[r, \"f\"] & B\n", "\\end{tikzcd}",
  ].join("")

  let imported = @engine.Quiver::try_import_tikz_cd_result(input)
  inspect(imported.ok, content="false")
  inspect(imported.quiver is None, content="true")
  match imported.error {
    Some(error) => {
      inspect(error.kind, content="option")
      inspect(
        error.message.contains("unknown tikzcd diagram option"),
        content="true",
      )
    }
    None => abort("expected import error")
  }
}

///|
test "tikz-cd parser corpus imports supported snippets" {
  let cases = @engine.tikz_parser_corpus_manifest_cases().filter(parser_case =>
    parser_case.engine_group == "valid"
  )
  assert_true(!cases.is_empty())
  for parser_case in cases {
    let imported = tikz_test_import_success(parser_case.snippet)
    assert_true(
      imported.quiver.all_cell_ids().length() >=
      parser_case.runtime_min_cells.unwrap_or(2),
      msg=parser_case.id,
    )
  }
}

///|
test "tikz-cd parser corpus rejects unsupported and invalid snippets" {
  let cases = @engine.tikz_parser_corpus_manifest_cases().filter(parser_case =>
    parser_case.engine_group is ("compat_fail_fast" | "invalid_fail_fast")
  )
  assert_true(!cases.is_empty())
  for parser_case in cases {
    tikz_test_assert_import_failure(
      parser_case.snippet,
      context=tikz_parser_corpus_engine_context(parser_case),
    )
  }
}

///|
test "tikz-cd import parser creates implicit vertices for coordinate arrows" {
  let input = [
    "\\begin{tikzcd}\n", "\\arrow[from=1-1, to=1-2, \"f\"]\n", "\\end{tikzcd}",
  ].join("")

  let quiver = tikz_test_import_quiver(input)
  debug_inspect(quiver.all_cell_ids(), content="[1, 2, 3]")

  let mut empty_vertex_count = 0
  for cell in quiver.all_cells() {
    match cell {
      @engine.CellData::Vertex(vertex) =>
        if vertex.cell.label == "" {
          empty_vertex_count = empty_vertex_count + 1
        }
      _ => ()
    }
  }
  inspect(empty_vertex_count, content="2")

  match find_edge_by_label(quiver, "f") {
    Some(edge) => {
      inspect(edge.source == 1, content="true")
      inspect(edge.target == 2, content="true")
    }
    None => abort("expected edge f")
  }
}

///|
test "tikz-cd import parser keeps explicit empty-label vertex cells" {
  let input = ["\\begin{tikzcd}\n", "A & {} & B\n", "\\end{tikzcd}"].join("")

  let quiver = tikz_test_import_quiver(input)
  debug_inspect(quiver.all_cell_ids(), content="[1, 2, 3]")

  match tikz_test_find_vertex_id_by_label(quiver, "") {
    Some(_) => inspect(true, content="true")
    None => abort("expected explicit empty-label vertex")
  }
}

///|
test "tikz-cd import falls back to minimal parser for malformed share comment" {
  let input = [
    "% https://q.uiver.app\n", "\\begin{tikzcd}\n", "A \\arrow[r, \"f\"] & B\n",
    "\\end{tikzcd}",
  ].join("")

  let imported = tikz_test_import_success(input)
  debug_inspect(imported.macro_url, content="None")
  debug_inspect(imported.renderer, content="None")
  inspect(imported.embed, content="false")
  debug_inspect(imported.quiver.all_cell_ids(), content="[1, 2, 3]")

  let source_id = match
    tikz_test_find_vertex_id_by_label(imported.quiver, "A") {
    Some(value) => value
    None => abort("expected vertex A")
  }
  let target_id = match
    tikz_test_find_vertex_id_by_label(imported.quiver, "B") {
    Some(value) => value
    None => abort("expected vertex B")
  }
  match find_edge_by_label(imported.quiver, "f") {
    Some(edge) => {
      inspect(edge.source == source_id, content="true")
      inspect(edge.target == target_id, content="true")
    }
    None => abort("expected edge f")
  }
}

///|
test "tikz-cd import parser resolves forward named edge references" {
  let input = [
    "\\begin{tikzcd}\n", "A & B\n", "\\arrow[from=0, to=1-2, \"alpha\"]\n", "\\arrow[\"\"{name=0, anchor=center, inner sep=0}, from=1-1, to=1-2, \"f\"]\n",
    "\\end{tikzcd}",
  ].join("")

  let quiver = tikz_test_import_quiver(input)
  debug_inspect(quiver.all_cell_ids(), content="[1, 2, 3, 4]")

  let target_id = match tikz_test_find_vertex_id_by_label(quiver, "B") {
    Some(value) => value
    None => abort("expected vertex B")
  }
  let base_edge_id = match find_edge_by_label(quiver, "f") {
    Some(edge) => edge.cell.id
    None => abort("expected edge f")
  }
  match find_edge_by_label(quiver, "alpha") {
    Some(edge) => {
      inspect(edge.source == base_edge_id, content="true")
      inspect(edge.target == target_id, content="true")
    }
    None => abort("expected edge alpha")
  }
}

///|
test "tikz-cd import parser resolves forward phantom named anchors" {
  let input = [
    "\\begin{tikzcd}\n", "A & B\n", "\\arrow[from=0p, to=1-2, \"beta\"]\n", "\\arrow[\"\"{name=0, anchor=center, inner sep=0}, from=1-1, to=1-2, \"f\"]\n",
    "\\arrow[\"\"{name=0p, anchor=center, inner sep=0}, phantom, from=1-1, to=1-2, start anchor=center, end anchor=center]\n",
    "\\end{tikzcd}",
  ].join("")

  let quiver = tikz_test_import_quiver(input)
  debug_inspect(quiver.all_cell_ids(), content="[1, 2, 3, 4]")

  let mut edge_count = 0
  for cell in quiver.all_cells() {
    match cell {
      @engine.CellData::Edge(_) => edge_count = edge_count + 1
      _ => ()
    }
  }
  inspect(edge_count, content="2")

  let target_id = match tikz_test_find_vertex_id_by_label(quiver, "B") {
    Some(value) => value
    None => abort("expected vertex B")
  }
  let base_edge_id = match find_edge_by_label(quiver, "f") {
    Some(edge) => edge.cell.id
    None => abort("expected edge f")
  }
  match find_edge_by_label(quiver, "beta") {
    Some(edge) => {
      inspect(edge.source == base_edge_id, content="true")
      inspect(edge.target == target_id, content="true")
      inspect(edge.options.edge_alignment.source, content="false")
      inspect(edge.options.edge_alignment.target, content="true")
    }
    None => abort("expected edge beta")
  }
}

///|
test "tikz-cd import parser keeps non-helper phantom arrows as edges" {
  let input = [
    "\\begin{tikzcd}\n", "A \\arrow[r, phantom, \"p\"] & B\n", "\\end{tikzcd}",
  ].join("")

  let quiver = tikz_test_import_quiver(input)
  match find_edge_by_label(quiver, "p") {
    Some(edge) => {
      inspect(edge.options.style.tail.name, content="none")
      inspect(edge.options.style.body.name, content="none")
      inspect(edge.options.style.head.name, content="none")
      inspect(
        edge.options.label_alignment is @engine.LabelAlignment::Centre,
        content="true",
      )
    }
    None => abort("expected non-helper phantom edge p")
  }
}

///|
test "tikz-cd import parser maps no tail flag and keeps option order" {
  let input = [
    "\\begin{tikzcd}\n", "A \\arrow[r, \"t\", tail reversed, no tail] & B\n", "\\end{tikzcd}",
  ].join("")

  let quiver = tikz_test_import_quiver(input)
  match find_edge_by_label(quiver, "t") {
    Some(edge) => {
      inspect(edge.options.style.tail.name, content="none")
      inspect(edge.options.style.head.name, content="arrowhead")
    }
    None => abort("expected edge t")
  }
}

///|
test "tikz-cd import parser maps advanced arrow style and level options" {
  let input = [
    "\\begin{tikzcd}\n", "A \\arrow[r, \"g\", two heads, hook'] & B \\\\\n", "C \\arrow[r, \"h\", harpoon', draw=none] & D\n",
    "\\end{tikzcd}",
  ].join("")

  let quiver = tikz_test_import_quiver(input)
  match find_edge_by_label(quiver, "g") {
    Some(edge) => {
      inspect(edge.options.style.head.name, content="epi")
      inspect(edge.options.style.tail.name, content="hook")
      inspect(edge.options.style.tail.side, content="bottom")
    }
    None => abort("expected edge g")
  }
  match find_edge_by_label(quiver, "h") {
    Some(edge) => {
      // draw=none takes precedence and normalises to empty arrow endpoints.
      inspect(edge.options.style.tail.name, content="none")
      inspect(edge.options.style.body.name, content="none")
      inspect(edge.options.style.head.name, content="none")
    }
    None => abort("expected edge h")
  }
}

///|
test "tikz-cd import parser maps label-local swap description marking and pos" {
  let swap_input = [
    "\\begin{tikzcd}\n", "A \\arrow[r, \"s\"'] & B\n", "\\end{tikzcd}",
  ].join("")
  let description_input = [
    "\\begin{tikzcd}\n", "A \\arrow[r, \"d\"{description, pos=0.25}] & B\n", "\\end{tikzcd}",
  ].join("")
  let over_input = [
    "\\begin{tikzcd}\n", "A \\arrow[r, \"o\"{marking, allow upside down, pos=.75}] & B\n",
    "\\end{tikzcd}",
  ].join("")

  let swap_quiver = tikz_test_import_quiver(swap_input)
  match find_edge_by_label(swap_quiver, "s") {
    Some(edge) => {
      inspect(
        edge.options.label_alignment is @engine.LabelAlignment::Right,
        content="true",
      )
      inspect(edge.options.label_position, content="50")
    }
    None => abort("expected edge s")
  }

  let description_quiver = tikz_test_import_quiver(description_input)
  match find_edge_by_label(description_quiver, "d") {
    Some(edge) => {
      inspect(
        edge.options.label_alignment is @engine.LabelAlignment::Centre,
        content="true",
      )
      inspect(edge.options.label_position, content="25")
    }
    None => abort("expected edge d")
  }

  let over_quiver = tikz_test_import_quiver(over_input)
  match find_edge_by_label(over_quiver, "o") {
    Some(edge) => {
      inspect(
        edge.options.label_alignment is @engine.LabelAlignment::Over,
        content="true",
      )
      inspect(edge.options.label_position, content="75")
    }
    None => abort("expected edge o")
  }
}

///|
test "tikz-cd import parser maps geometry shift curve and between options" {
  let input = [
    "\\begin{tikzcd}\n", "A \\arrow[r, \"m\", shift right=2, curve={height=-6pt}, between={0.1}{0.8}] & B \\\\\n",
    "C \\arrow[r, \"n\", shift left] & D\n", "\\end{tikzcd}",
  ].join("")

  let quiver = tikz_test_import_quiver(input)
  match find_edge_by_label(quiver, "m") {
    Some(edge) => {
      inspect(edge.options.offset, content="2")
      inspect(edge.options.curve, content="-1")
      inspect(edge.options.shorten.source, content="10")
      inspect(edge.options.shorten.target, content="20")
    }
    None => abort("expected edge m")
  }
  match find_edge_by_label(quiver, "n") {
    Some(edge) => inspect(edge.options.offset, content="-1")
    None => abort("expected edge n")
  }
}

///|
test "tikz-cd import parser maps loop flag and loop geometry options" {
  let input = [
    "\\begin{tikzcd}\n", "A \\arrow[loop, \"a\"] \\\\\n", "B \\arrow[loop, in=55, out=125, distance=10mm, \"b\"] \\\\\n",
    "C \\arrow[loop left, in=305, out=235, distance=10mm, \"c\"] \\\\\n", "D \\arrow[loop, in=55, out=125, distance=10pt, \"d\"] \\\\\n",
    "E \\arrow[loop, in=55, out=125, distance=7.5em, \"e\"]\n", "\\end{tikzcd}",
  ].join("")

  let quiver = tikz_test_import_quiver(input)

  match tikz_test_find_edge_by_vertex_labels(quiver, "A", "A") {
    Some(edge) => {
      inspect(edge.cell.label, content="a")
      inspect(edge.source == edge.target, content="true")
      inspect(edge.options.radius, content="3")
    }
    None => abort("expected loop edge A->A")
  }

  match tikz_test_find_edge_by_vertex_labels(quiver, "B", "B") {
    Some(edge) => {
      inspect(edge.cell.label, content="b")
      inspect(edge.source == edge.target, content="true")
      inspect(edge.options.radius, content="3")
      inspect(edge.options.angle, content="0")
    }
    None => abort("expected loop edge B->B")
  }

  match tikz_test_find_edge_by_vertex_labels(quiver, "C", "C") {
    Some(edge) => {
      inspect(edge.cell.label, content="c")
      inspect(edge.source == edge.target, content="true")
      inspect(edge.options.radius, content="-3")
      inspect(edge.options.angle, content="0")
    }
    None => abort("expected loop edge C->C")
  }

  match tikz_test_find_edge_by_vertex_labels(quiver, "D", "D") {
    Some(edge) => {
      inspect(edge.cell.label, content="d")
      inspect(edge.source == edge.target, content="true")
      inspect(edge.options.radius, content="3")
      inspect(edge.options.angle, content="0")
    }
    None => abort("expected loop edge D->D")
  }

  match tikz_test_find_edge_by_vertex_labels(quiver, "E", "E") {
    Some(edge) => {
      inspect(edge.cell.label, content="e")
      inspect(edge.source == edge.target, content="true")
      inspect(edge.options.radius, content="2")
      inspect(edge.options.angle, content="0")
    }
    None => abort("expected loop edge E->E")
  }
}

///|
test "tikz-cd import parser rejects invalid loop and self-target combinations" {
  tikz_test_assert_import_failure(
    ["\\begin{tikzcd}\n", "A \\arrow[r, loop, \"bad\"] & B\n", "\\end{tikzcd}"].join(
      "",
    ),
    context="invalid loop source-target pair",
  )
  tikz_test_assert_import_failure(
    [
      "\\begin{tikzcd}\n", "E \\arrow[from=1-1, to=1-1, \"self\"] & F\n", "\\end{tikzcd}",
    ].join(""),
    context="non-loop self-target arrow",
  )
}

///|
test "tikz-cd import parser maps draw text and shared colour options" {
  let input = [
    "\\begin{tikzcd}\n", "A \\arrow[r, \"f\"{text=blue}, draw=red] & B \\\\\n", "C \\arrow[r, \"g\", color=green] & D \\\\\n",
    "E \\arrow[r, \"h\", draw={rgb,255:red,255;green,128;blue,0}] & F\n", "\\end{tikzcd}",
  ].join("")

  let quiver = tikz_test_import_quiver(input)
  match find_edge_by_label(quiver, "f") {
    Some(edge) => {
      inspect(edge.options.colour.h, content="0")
      inspect(edge.options.colour.s, content="100")
      inspect(edge.options.colour.l, content="50")
      inspect(edge.cell.label_colour.h, content="240")
      inspect(edge.cell.label_colour.s, content="100")
      inspect(edge.cell.label_colour.l, content="50")
    }
    None => abort("expected edge f")
  }

  match find_edge_by_label(quiver, "g") {
    Some(edge) => {
      inspect(edge.options.colour.h, content="120")
      inspect(edge.options.colour.s, content="100")
      inspect(edge.options.colour.l, content="25")
      inspect(edge.cell.label_colour.h, content="120")
      inspect(edge.cell.label_colour.s, content="100")
      inspect(edge.cell.label_colour.l, content="25")
    }
    None => abort("expected edge g")
  }

  match find_edge_by_label(quiver, "h") {
    Some(edge) => {
      inspect(edge.options.colour.h, content="30")
      inspect(edge.options.colour.s, content="100")
      inspect(edge.options.colour.l, content="50")
    }
    None => abort("expected edge h")
  }
}

///|
test "tikz-cd import parser maps arrow body decoration options" {
  let input = [
    "\\begin{tikzcd}\n", "A \\arrow[r, \"f\", \"\\shortmid\"{marking, text=red}] & B \\\\\n",
    "C \\arrow[r, \"\\shortmid\\shortmid\"{marking, text=blue}] & D \\\\\n", "E \\arrow[r, \"\\bullet\"{marking, text=green}] & F \\\\\n",
    "G \\arrow[r, \"\\bullet\"{marking, text=\\pgfkeysvalueof{/tikz/commutative diagrams/background color}}, \"\\circ\"{marking, text=orange}] & H\n",
    "\\end{tikzcd}",
  ].join("")

  let quiver = tikz_test_import_quiver(input)

  match tikz_test_find_edge_by_vertex_labels(quiver, "A", "B") {
    Some(edge) => {
      inspect(edge.cell.label, content="f")
      inspect(edge.options.style.name, content="arrow")
      inspect(edge.options.style.body.name, content="barred")
      inspect(edge.options.colour.h, content="0")
      inspect(edge.options.colour.s, content="100")
      inspect(edge.options.colour.l, content="50")
    }
    None => abort("expected edge A->B")
  }

  match tikz_test_find_edge_by_vertex_labels(quiver, "C", "D") {
    Some(edge) => {
      inspect(edge.cell.label, content="")
      inspect(edge.options.style.body.name, content="double barred")
      inspect(edge.options.colour.h, content="240")
      inspect(edge.options.colour.s, content="100")
      inspect(edge.options.colour.l, content="50")
    }
    None => abort("expected edge C->D")
  }

  match tikz_test_find_edge_by_vertex_labels(quiver, "E", "F") {
    Some(edge) => {
      inspect(edge.cell.label, content="")
      inspect(edge.options.style.body.name, content="bullet solid")
      inspect(edge.options.colour.h, content="120")
      inspect(edge.options.colour.s, content="100")
      inspect(edge.options.colour.l, content="25")
    }
    None => abort("expected edge E->F")
  }

  match tikz_test_find_edge_by_vertex_labels(quiver, "G", "H") {
    Some(edge) => {
      inspect(edge.cell.label, content="")
      inspect(edge.options.style.body.name, content="bullet hollow")
      inspect(edge.options.colour.h, content="30")
      inspect(edge.options.colour.s, content="100")
      inspect(edge.options.colour.l, content="50")
    }
    None => abort("expected edge G->H")
  }
}

///|
test "tikz-cd import parser keeps escaped quotes inside quoted labels" {
  let input = [
    "\\begin{tikzcd}\n", "A \\arrow[r, \"f\\\"g\"] & B\n", "\\end{tikzcd}",
  ].join("")

  let quiver = tikz_test_import_quiver(input)
  debug_inspect(quiver.all_cell_ids(), content="[1, 2, 3]")

  let source_id = match tikz_test_find_vertex_id_by_label(quiver, "A") {
    Some(value) => value
    None => abort("expected vertex A")
  }
  let target_id = match tikz_test_find_vertex_id_by_label(quiver, "B") {
    Some(value) => value
    None => abort("expected vertex B")
  }
  match find_edge_by_label(quiver, "f\"g") {
    Some(edge) => {
      inspect(edge.source == source_id, content="true")
      inspect(edge.target == target_id, content="true")
    }
    None => abort("expected edge label with escaped quote")
  }
}

///|
test "tikz-cd import parser does not split rows inside braced labels" {
  let input = ["\\begin{tikzcd}\n", "{A \\\\ B} & C\n", "\\end{tikzcd}"].join(
    "",
  )

  let quiver = tikz_test_import_quiver(input)
  debug_inspect(quiver.all_cell_ids(), content="[1, 2]")

  match tikz_test_find_vertex_id_by_label(quiver, "A \\\\ B") {
    Some(_) => inspect(true, content="true")
    None => abort("expected multiline-style label")
  }
  match tikz_test_find_vertex_id_by_label(quiver, "C") {
    Some(_) => inspect(true, content="true")
    None => abort("expected vertex C")
  }
}

///|
test "tikz-cd import parser still parses top-level arrow after braced label text" {
  let input = [
    "\\begin{tikzcd}\n", "{\\texttt{\\arrow[r]}} \\arrow[r, \"f\"] & B\n", "\\end{tikzcd}",
  ].join("")

  let quiver = tikz_test_import_quiver(input)
  debug_inspect(quiver.all_cell_ids(), content="[1, 2, 3]")
  match find_edge_by_label(quiver, "f") {
    Some(edge) => {
      inspect(edge.source == 1, content="true")
      inspect(edge.target == 2, content="true")
    }
    None => abort("expected top-level edge f")
  }
}

///|
test "tikz-cd import parser ignores commented end token inside body" {
  let input = [
    "\\begin{tikzcd}\n", "A \\arrow[r, \"f\"] & B % \\end{tikzcd}\n", "\\\\\n", "C & D\n",
    "\\end{tikzcd}",
  ].join("")

  let quiver = tikz_test_import_quiver(input)
  debug_inspect(quiver.all_cell_ids(), content="[1, 2, 3, 4, 5]")

  match tikz_test_find_vertex_id_by_label(quiver, "C") {
    Some(_) => inspect(true, content="true")
    None => abort("expected vertex C from second row")
  }
  match tikz_test_find_vertex_id_by_label(quiver, "D") {
    Some(_) => inspect(true, content="true")
    None => abort("expected vertex D from second row")
  }
}
