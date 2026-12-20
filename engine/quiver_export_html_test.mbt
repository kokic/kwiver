///|
test "quiver html export for empty quiver uses #embed and fixed size" {
  let quiver = @engine.Quiver::new()
  let settings = @engine.HtmlEmbedExportSettings::default("https://q.uiver.app").with_fixed_size(
    500, 320,
  )

  inspect(
    quiver.export_html_embed(settings),
    content="<!-- https://q.uiver.app -->\n<iframe class=\"quiver-embed\" src=\"https://q.uiver.app#embed\" width=\"500\" height=\"320\" style=\"border-radius: 8px; border: none;\"></iframe>",
  )
}

///|
test "quiver html export for non-empty quiver includes q payload and &embed" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let settings = @engine.HtmlEmbedExportSettings::default("https://q.uiver.app").with_fixed_size(
    400, 400,
  )
  let payload = quiver.export_base64_v0()
  let expected = [
    "<!-- https://q.uiver.app#q=", payload, " -->\n<iframe class=\"quiver-embed\" src=\"https://q.uiver.app#q=",
    payload, "&embed\" width=\"400\" height=\"400\" style=\"border-radius: 8px; border: none;\"></iframe>",
  ].join("")

  inspect(quiver.export_html_embed(settings), content=expected)
}

///|
test "quiver html export dynamic size uses padding" {
  let quiver = @engine.Quiver::new()
  let settings = @engine.HtmlEmbedExportSettings::default("https://q.uiver.app").with_dynamic_size(
    300,
    200,
    embed_padding=10,
  )

  let html = quiver.export_html_embed(settings)
  inspect(
    html,
    content="<!-- https://q.uiver.app -->\n<iframe class=\"quiver-embed\" src=\"https://q.uiver.app#embed\" width=\"320\" height=\"220\" style=\"border-radius: 8px; border: none;\"></iframe>",
  )
}

///|
test "quiver html import wrapper roundtrips from embed output and preserves metadata" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))
  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(3, "f", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black()),
    ),
  )
  quiver.connect(1, 2, 3)

  let settings = @engine.HtmlEmbedExportSettings::default("https://q.uiver.app")
  let options = @engine.HtmlEmbedExportOptions::default()
    .with_share_base_url("https://q.uiver.app")
    .with_renderer("svg")
    .with_macro_url("https://example.com/macros.tex")
  let out = quiver.export_html_embed(settings, options~)

  let imported = @engine.Quiver::import_html_embed_result(out)
  debug_inspect(imported.quiver.all_cell_ids(), content="[1, 2, 3]")
  match imported.renderer {
    Some(value) => inspect(value, content="svg")
    None => abort("expected renderer")
  }
  match imported.macro_url {
    Some(value) => inspect(value, content="https://example.com/macros.tex")
    None => abort("expected macro_url")
  }
  inspect(imported.embed, content="true")

  let imported_quiver = @engine.Quiver::import_html_embed(out)
  debug_inspect(imported_quiver.all_cell_ids(), content="[1, 2, 3]")
}

///|
test "quiver html import wrapper falls back to comment when iframe src is absent" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload = quiver.export_base64_v0()
  let comment_only = ["<!-- https://q.uiver.app#q=", payload, " -->"].join("")

  let imported = @engine.Quiver::import_html_embed_result(comment_only)
  debug_inspect(imported.quiver.all_cell_ids(), content="[1]")
  inspect(imported.embed, content="false")
}
