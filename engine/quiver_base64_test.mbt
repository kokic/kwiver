///|
fn find_edge(quiver : @engine.Quiver, id : Int32) -> @engine.Edge? {
  for cell in quiver.all_cells() {
    match cell {
      @engine.CellData::Edge(edge) => if edge.cell.id == id { return Some(edge) }
      _ => ()
    }
  }
  None
}

///|
fn find_edge_by_label(quiver : @engine.Quiver, label : String) -> @engine.Edge? {
  for cell in quiver.all_cells() {
    match cell {
      @engine.CellData::Edge(edge) => if edge.cell.label == label { return Some(edge) }
      _ => ()
    }
  }
  None
}

///|
fn find_vertex_by_label(quiver : @engine.Quiver, label : String) -> @engine.Vertex? {
  for cell in quiver.all_cells() {
    match cell {
      @engine.CellData::Vertex(vertex) =>
        if vertex.cell.label == label {
          return Some(vertex)
        }
      _ => ()
    }
  }
  None
}

///|
fn base64_encode_json(input : String) -> String {
  @base64.encode(@utf8.encode(input))
}

///|
fn base64_decode_json_array(encoded : String) -> Array[Json] raise {
  let decoded = @utf8.decode(@base64.decode(encoded))
  @json.from_json(@json.parse(decoded))
}

///|
fn alignment_variant_to_int(alignment : @engine.LabelAlignment) -> Int32 {
  match alignment {
    @engine.LabelAlignment::Left => 0
    @engine.LabelAlignment::Centre => 1
    @engine.LabelAlignment::Right => 2
    @engine.LabelAlignment::Over => 3
  }
}

///|
test "base64 v0 roundtrip preserves ids and structure" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))

  let options = @engine.EdgeOptions::at_level(1)
  let edge = @engine.Edge::new(3, "f", 1, 2, options, @engine.Colour::new(120, 60, 60, 1.0))
  quiver.add(@engine.CellData::from_edge(edge))
  quiver.connect(1, 2, 3)

  let encoded = quiver.export_base64_v0()
  let decoded = @engine.Quiver::import_base64_v0(encoded)

  debug_inspect(decoded.all_cell_ids(), content="[1, 2, 3]")
  debug_inspect(decoded.connected_components([1]), content="[1, 2, 3]")
}

///|
test "base64 v0 roundtrip preserves edge options" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(10, "X", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(11, "Y", 2, 1)))

  let options = @engine.EdgeOptions::at_level(1)
  let edge = @engine.Edge::new(12, "g", 10, 11, options, @engine.Colour::new(30, 60, 60, 1.0))
  quiver.add(@engine.CellData::from_edge(edge))
  quiver.connect(10, 11, 12)

  let encoded = quiver.export_base64_v0()
  let decoded = @engine.Quiver::import_base64_v0(encoded)
  let decoded_edge = find_edge_by_label(decoded, "g")

  inspect(decoded_edge is Some(_), content="true")
  match decoded_edge {
    Some(edge) => {
      inspect(edge.options.label_position, content="50")
      inspect(edge.options.offset, content="0")
      inspect(edge.options.curve, content="0")
      inspect(edge.options.shorten.source, content="0")
      inspect(edge.options.shorten.target, content="0")
      inspect(edge.options.style.body.name, content="cell")
      inspect(edge.cell.label_colour.h, content="30")
    }
    None => abort("expected edge")
  }
}

///|
test "base64 v0 roundtrip preserves self-loop geometry" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))

  let options = @engine.EdgeOptions::at_level(1).with_radius(5).with_angle(45)
  let edge = @engine.Edge::new(2, "l", 1, 1, options, @engine.Colour::black())
  quiver.add(@engine.CellData::from_edge(edge))
  quiver.connect(1, 1, 2)

  let encoded = quiver.export_base64_v0()
  let decoded = @engine.Quiver::import_base64_v0(encoded)
  let decoded_edge = find_edge_by_label(decoded, "l")

  inspect(decoded_edge is Some(_), content="true")
  match decoded_edge {
    Some(edge) => {
      inspect(edge.options.shape is @engine.EdgeShape::Arc, content="true")
      inspect(edge.options.radius, content="5")
      inspect(edge.options.angle, content="45")
    }
    None => abort("expected loop edge")
  }
}

///|
test "base64 v0 roundtrip preserves default loop shape" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))

  let options = @engine.EdgeOptions::at_level(1).with_shape_arc()
  let edge = @engine.Edge::new(2, "loop-default", 1, 1, options, @engine.Colour::black())
  quiver.add(@engine.CellData::from_edge(edge))
  quiver.connect(1, 1, 2)

  let encoded = quiver.export_base64_v0()
  let decoded = @engine.Quiver::import_base64_v0(encoded)
  let decoded_edge = find_edge_by_label(decoded, "loop-default")

  inspect(decoded_edge is Some(_), content="true")
  match decoded_edge {
    Some(edge) => {
      inspect(edge.options.shape is @engine.EdgeShape::Arc, content="true")
      inspect(edge.options.radius, content="3")
      inspect(edge.options.angle, content="0")
    }
    None => abort("expected loop edge")
  }
}

///|
test "base64 v0 roundtrip preserves explicit edge level" {
  let encoded = base64_encode_json(
    "[0,2,[0,0,\"A\"],[1,0,\"B\"],[0,1,\"n\",0,{\"level\":4}]]",
  )
  let quiver = @engine.Quiver::import_base64_v0(encoded)
  let re_encoded = quiver.export_base64_v0()
  let root = base64_decode_json_array(re_encoded)
  let encoded_edge : Array[Json] = @json.from_json(root.unsafe_get(4))
  let encoded_options : Map[String, Json] = @json.from_json(
    encoded_edge.unsafe_get(4),
  )
  let decoded = @engine.Quiver::import_base64_v0(re_encoded)
  let decoded_edge = find_edge_by_label(decoded, "n")

  inspect(encoded_options.get("level") is Some(_), content="true")
  inspect(decoded_edge is Some(_), content="true")
  match decoded_edge {
    Some(edge) => {
      inspect(edge.cell.level, content="1")
      inspect(edge.options.level, content="4")
    }
    None => abort("expected lifted edge")
  }
}

///|
test "base64 v0 selection export includes transitive dependencies by default" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))
  let edge = @engine.Edge::new(3, "f", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black())
  quiver.add(@engine.CellData::from_edge(edge))
  quiver.connect(1, 2, 3)

  let encoded = quiver.export_base64_v0_selection([3])
  let decoded = @engine.Quiver::import_base64_v0(encoded)
  debug_inspect(decoded.all_cell_ids(), content="[1, 2, 3]")
}

///|
test "base64 v0 selection export without dependencies skips dangling edges" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))
  let edge = @engine.Edge::new(3, "f", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black())
  quiver.add(@engine.CellData::from_edge(edge))
  quiver.connect(1, 2, 3)

  let encoded = quiver.export_base64_v0_selection(
    [1, 3],
    include_dependencies=false,
  )
  let decoded = @engine.Quiver::import_base64_v0(encoded)
  debug_inspect(decoded.all_cell_ids(), content="[1]")
}

///|
test "base64 v0 selection import result remaps ids and applies origin offset" {
  let source = @engine.Quiver::new()
  source.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(10, "A", 4, 9)))
  source.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(20, "B", 6, 10)))
  let edge = @engine.Edge::new(
    30,
    "f",
    10,
    20,
    @engine.EdgeOptions::at_level(1),
    @engine.Colour::black(),
  )
  source.add(@engine.CellData::from_edge(edge))
  source.connect(10, 20, 30)
  let payload = source.export_base64_v0_selection([30])

  let target = @engine.Quiver::new()
  target.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "Existing", 0, 0)))

  let mut next_id = 1
  let alloc = () => {
    let id = next_id
    next_id = next_id + 1
    id
  }

  let result = target.import_base64_v0_selection_result(payload, 5, 7, alloc)

  debug_inspect(result.imported_ids, content="[2, 3, 4]")
  match result.id_remap.get(1) {
    Some(value) => inspect(value, content="2")
    None => abort("expected remap for source vertex")
  }
  match result.id_remap.get(2) {
    Some(value) => inspect(value, content="3")
    None => abort("expected remap for target vertex")
  }
  match result.id_remap.get(3) {
    Some(value) => inspect(value, content="4")
    None => abort("expected remap for edge")
  }

  match find_vertex_by_label(target, "A") {
    Some(vertex) => {
      inspect(vertex.x, content="5")
      inspect(vertex.y, content="7")
    }
    None => abort("expected imported vertex A")
  }
  match find_vertex_by_label(target, "B") {
    Some(vertex) => {
      inspect(vertex.x, content="7")
      inspect(vertex.y, content="8")
    }
    None => abort("expected imported vertex B")
  }
  match find_edge_by_label(target, "f") {
    Some(imported_edge) => {
      inspect(imported_edge.source, content="2")
      inspect(imported_edge.target, content="3")
    }
    None => abort("expected imported edge")
  }
}

///|
test "base64 v0 selection import result keeps target unchanged for empty payload" {
  let source = @engine.Quiver::new()
  source.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  source.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))
  let edge = @engine.Edge::new(3, "f", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black())
  source.add(@engine.CellData::from_edge(edge))
  source.connect(1, 2, 3)

  let payload = source.export_base64_v0_selection(
    [3],
    include_dependencies=false,
  )
  let target = @engine.Quiver::new()
  target.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(9, "Existing", 2, 2)))

  let mut next_id = 10
  let alloc = () => {
    let id = next_id
    next_id = next_id + 1
    id
  }

  let result = target.import_base64_v0_selection_result(payload, 0, 0, alloc)
  debug_inspect(result.imported_ids, content="[]")
  inspect(result.id_remap.length(), content="0")
  debug_inspect(target.all_cell_ids(), content="[9]")
}

///|
test "base64 v0 selection auto-id import skips existing ids deterministically" {
  let source = @engine.Quiver::new()
  source.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(10, "A", 0, 0)))
  source.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(20, "B", 1, 0)))
  let edge = @engine.Edge::new(
    30,
    "f",
    10,
    20,
    @engine.EdgeOptions::at_level(1),
    @engine.Colour::black(),
  )
  source.add(@engine.CellData::from_edge(edge))
  source.connect(10, 20, 30)
  let payload = source.export_base64_v0_selection([30])

  let target = @engine.Quiver::new()
  target.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "P", 0, 0)))
  target.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "Q", 1, 0)))
  target.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(4, "R", 2, 0)))

  let result = target.import_base64_v0_selection_auto_ids(
    payload,
    8,
    9,
    start_id=1,
  )
  debug_inspect(result.imported_ids, content="[3, 5, 6]")
  match result.id_remap.get(1) {
    Some(value) => inspect(value, content="3")
    None => abort("expected remap for source vertex")
  }
  match result.id_remap.get(2) {
    Some(value) => inspect(value, content="5")
    None => abort("expected remap for target vertex")
  }
  match result.id_remap.get(3) {
    Some(value) => inspect(value, content="6")
    None => abort("expected remap for edge")
  }

  match find_vertex_by_label(target, "A") {
    Some(vertex) => {
      inspect(vertex.x, content="8")
      inspect(vertex.y, content="9")
    }
    None => abort("expected imported vertex A")
  }
  match find_vertex_by_label(target, "B") {
    Some(vertex) => {
      inspect(vertex.x, content="9")
      inspect(vertex.y, content="9")
    }
    None => abort("expected imported vertex B")
  }
  match find_edge_by_label(target, "f") {
    Some(imported_edge) => {
      inspect(imported_edge.source, content="3")
      inspect(imported_edge.target, content="5")
    }
    None => abort("expected imported edge")
  }
}

///|
test "base64 v0 import supports js canonical minimal layout" {
  let encoded = base64_encode_json("[0,2,[0,0,\"A\"],[1,0,\"B\"],[0,1,\"f\"]]")
  let decoded = @engine.Quiver::import_base64_v0(encoded)

  debug_inspect(decoded.all_cell_ids(), content="[1, 2, 3]")
  match find_edge(decoded, 3) {
    Some(edge) => {
      inspect(edge.source, content="1")
      inspect(edge.target, content="2")
      inspect(edge.cell.label, content="f")
    }
    None => abort("expected edge")
  }
}

///|
test "base64 v0 import supports js canonical edge option deltas" {
  let encoded = base64_encode_json(
    [
      "[0,2,[0,0,\"A\"],[1,0,\"B\"],[0,1,\"g\",2,{\"offset\":7,\"curve\":20,\"shorten\":{\"source\":5,\"target\":6},\"colour\":[120,60,50,1],\"edge_alignment\":{\"source\":false},\"style\":{\"tail\":{\"name\":\"hook\",\"side\":\"left\"},\"body\":{\"name\":\"barred\"},\"head\":{\"name\":\"none\"}}},[30,50,50,1]]]",
    ].join(""),
  )
  let decoded = @engine.Quiver::import_base64_v0(encoded)

  match find_edge(decoded, 3) {
    Some(edge) => {
      inspect(
        alignment_variant_to_int(edge.options.label_alignment),
        content="2",
      )
      inspect(edge.options.offset, content="7")
      inspect(edge.options.curve, content="20")
      inspect(edge.options.shorten.source, content="5")
      inspect(edge.options.shorten.target, content="6")
      inspect(edge.options.colour.h, content="120")
      inspect(edge.options.edge_alignment.source, content="false")
      inspect(edge.options.style.tail.name, content="hook")
      inspect(edge.options.style.tail.side, content="left")
      inspect(edge.options.style.body.name, content="barred")
      inspect(edge.options.style.head.name, content="none")
      inspect(edge.cell.label_colour.h, content="30")
    }
    None => abort("expected edge")
  }
}

///|
test "base64 v0 import supports legacy js length option" {
  let encoded = base64_encode_json(
    "[0,2,[0,0,\"A\"],[1,0,\"B\"],[0,1,\"h\",0,{\"length\":80}]]",
  )
  let decoded = @engine.Quiver::import_base64_v0(encoded)

  match find_edge(decoded, 3) {
    Some(edge) => {
      inspect(edge.options.shorten.source, content="10")
      inspect(edge.options.shorten.target, content="10")
    }
    None => abort("expected edge")
  }
}

///|
test "base64 v0 export omits alpha channel for opaque colours like js" {
  let quiver = @engine.Quiver::new()
  quiver.add(
    @engine.CellData::from_vertex(
      @engine.Vertex::new(1, "A", 0, 0, @engine.Colour::new(120, 60, 60, 1.0)),
    ),
  )
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))

  let options = @engine.EdgeOptions::at_level(1).with_colour(
    @engine.Colour::new(30, 60, 60, 1.0),
  )
  let edge = @engine.Edge::new(3, "f", 1, 2, options, @engine.Colour::new(240, 60, 60, 1.0))
  quiver.add(@engine.CellData::from_edge(edge))
  quiver.connect(1, 2, 3)

  let root = base64_decode_json_array(quiver.export_base64_v0())

  let vertex_cell : Array[Json] = @json.from_json(root.unsafe_get(2))
  let vertex_colour : Array[Double] = @json.from_json(vertex_cell.unsafe_get(3))
  inspect(vertex_colour.length(), content="3")

  let edge_cell : Array[Json] = @json.from_json(root.unsafe_get(4))
  let edge_options : Map[String, Json] = @json.from_json(
    edge_cell.unsafe_get(4),
  )
  let edge_colour = match edge_options.get("colour") {
    Some(value) => value
    None => abort("expected edge colour in options delta")
  }
  let edge_colour_values : Array[Double] = @json.from_json(edge_colour)
  inspect(edge_colour_values.length(), content="3")

  let label_colour_values : Array[Double] = @json.from_json(
    edge_cell.unsafe_get(5),
  )
  inspect(label_colour_values.length(), content="3")
}

///|
test "base64 v0 export treats all l=0 colours as default black in option delta" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))

  let options = @engine.EdgeOptions::at_level(1)
    .with_offset(7)
    .with_colour(@engine.Colour::new(240, 80, 0, 0.2))
  let edge = @engine.Edge::new(3, "", 1, 2, options, @engine.Colour::black())
  quiver.add(@engine.CellData::from_edge(edge))
  quiver.connect(1, 2, 3)

  let root = base64_decode_json_array(quiver.export_base64_v0())
  let edge_cell : Array[Json] = @json.from_json(root.unsafe_get(4))
  let edge_options : Map[String, Json] = @json.from_json(
    edge_cell.unsafe_get(4),
  )

  inspect(edge_options.contains("offset"), content="true")
  inspect(edge_options.contains("colour"), content="false")
}

///|
test "base64 share url encodes macro_url for non-empty quiver" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))

  let payload = quiver.export_base64_v0()
  let link = quiver.export_base64_share_url(
    Some("https://q.uiver.app"),
    Some("https://example.com/macros.tex"),
  )
  inspect(
    link ==
    [
      "https://q.uiver.app#q=", payload, "&macro_url=https%3A%2F%2Fexample.com%2Fmacros.tex",
    ].join(""),
    content="true",
  )
}

///|
test "base64 share url includes renderer when non-default" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))

  let payload = quiver.export_base64_v0()
  let link = quiver.export_base64_share_url(
    Some("https://q.uiver.app"),
    None,
    renderer="svg",
  )
  inspect(
    link == ["https://q.uiver.app#r=svg&q=", payload].join(""),
    content="true",
  )
}

///|
test "base64 share url omits renderer when default" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))

  let payload = quiver.export_base64_v0()
  let link = quiver.export_base64_share_url(
    Some("https://q.uiver.app"),
    None,
    renderer="canvas",
  )
  inspect(link == ["https://q.uiver.app#q=", payload].join(""), content="true")
}

///|
test "base64 share url percent-encodes renderer value" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))

  let payload = quiver.export_base64_v0()
  let link = quiver.export_base64_share_url(
    Some("https://q.uiver.app"),
    None,
    renderer="svg/canvas mode",
  )
  inspect(
    link == ["https://q.uiver.app#r=svg%2Fcanvas%20mode&q=", payload].join(""),
    content="true",
  )
}

///|
test "base64 share url keeps js encodeURIComponent-safe punctuation" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))

  let payload = quiver.export_base64_v0()
  let macro_url = "https://example.com/a!b*c'(d)e.tex"
  let renderer = "svg!*'()"
  let link = quiver.export_base64_share_url(
    Some("https://q.uiver.app"),
    Some(macro_url),
    renderer~,
  )
  let expected = [
    "https://q.uiver.app#r=svg!*'()&q=", payload, "&macro_url=https%3A%2F%2Fexample.com%2Fa!b*c'(d)e.tex",
  ].join("")

  inspect(link == expected, content="true")
}

///|
test "base64 share url uses configurable default renderer" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))

  let payload = quiver.export_base64_v0()
  let link = quiver.export_base64_share_url(
    Some("https://q.uiver.app"),
    None,
    renderer="svg",
    default_renderer="svg",
  )
  inspect(link == ["https://q.uiver.app#q=", payload].join(""), content="true")
}

///|
test "base64 share url for empty quiver returns base only" {
  let quiver = @engine.Quiver::new()
  let link = quiver.export_base64_share_url(
    Some("https://q.uiver.app"),
    Some("https://example.com/macros.tex"),
  )
  inspect(link, content="https://q.uiver.app")
}

///|
test "base64 share url without base returns payload" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload = quiver.export_base64_v0()
  let link = quiver.export_base64_share_url(
    None,
    Some("https://example.com/macros.tex"),
  )
  inspect(link, content=payload)
}

///|
test "base64 share url parser extracts payload renderer and macro_url" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload = quiver.export_base64_v0()
  let link = quiver.export_base64_share_url(
    Some("https://q.uiver.app"),
    Some("https://example.com/macros.tex"),
    renderer="svg",
  )
  let parsed = @engine.Quiver::parse_base64_share_url(link)

  match parsed.payload {
    Some(value) => inspect(value == payload, content="true")
    None => abort("expected payload")
  }
  match parsed.renderer {
    Some(value) => inspect(value, content="svg")
    None => abort("expected renderer")
  }
  match parsed.macro_url {
    Some(value) => inspect(value, content="https://example.com/macros.tex")
    None => abort("expected macro_url")
  }
  inspect(parsed.embed, content="false")
}

///|
test "base64 share url parser captures embed and normalises default renderer" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload = quiver.export_base64_v0()
  let link = [
    "https://q.uiver.app#r=canvas&q=", payload, "&macro_url=https%3A%2F%2Fexample.com%2Fmacros.tex&embed",
  ].join("")
  let parsed = @engine.Quiver::parse_base64_share_url(link)

  match parsed.payload {
    Some(value) => inspect(value == payload, content="true")
    None => abort("expected payload")
  }
  inspect(parsed.renderer is None, content="true")
  match parsed.macro_url {
    Some(value) => inspect(value, content="https://example.com/macros.tex")
    None => abort("expected macro_url")
  }
  inspect(parsed.embed, content="true")
}

///|
test "base64 share url parser supports hash embed without payload" {
  let parsed = @engine.Quiver::parse_base64_share_url("https://q.uiver.app#embed")
  inspect(parsed.payload is None, content="true")
  inspect(parsed.renderer is None, content="true")
  inspect(parsed.macro_url is None, content="true")
  inspect(parsed.embed, content="true")
}

///|
test "base64 share url parser supports hash question prefix and html ampersands" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload = quiver.export_base64_v0()
  let link = [
    "https://q.uiver.app#?r=svg&q=", payload, "&amp;macro_url=https%3A%2F%2Fexample.com%2Fmy+macros.tex&amp;embed",
  ].join("")
  let parsed = @engine.Quiver::parse_base64_share_url(link)

  match parsed.payload {
    Some(value) => inspect(value == payload, content="true")
    None => abort("expected payload")
  }
  match parsed.renderer {
    Some(value) => inspect(value, content="svg")
    None => abort("expected renderer")
  }
  match parsed.macro_url {
    Some(value) => inspect(value, content="https://example.com/my+macros.tex")
    None => abort("expected macro_url")
  }
  inspect(parsed.embed, content="true")
}

///|
test "base64 share url parser supports hashbang prefix" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload = quiver.export_base64_v0()
  let link = [
    "https://q.uiver.app#!r=svg&q=", payload, "&macro_url=https%3A%2F%2Fexample.com%2Fhashbang.tex&embed",
  ].join("")
  let parsed = @engine.Quiver::parse_base64_share_url(link)

  match parsed.payload {
    Some(value) => inspect(value == payload, content="true")
    None => abort("expected payload")
  }
  match parsed.renderer {
    Some(value) => inspect(value, content="svg")
    None => abort("expected renderer")
  }
  match parsed.macro_url {
    Some(value) => inspect(value, content="https://example.com/hashbang.tex")
    None => abort("expected macro_url")
  }
  inspect(parsed.embed, content="true")
}

///|
test "base64 share url parser supports hashbang question prefix" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload = quiver.export_base64_v0()
  let link = ["https://q.uiver.app#!?q=", payload, "&embed"].join("")
  let parsed = @engine.Quiver::parse_base64_share_url(link)

  match parsed.payload {
    Some(value) => inspect(value == payload, content="true")
    None => abort("expected payload")
  }
  inspect(parsed.embed, content="true")
}

///|
test "base64 share url parser supports query-style url without hash" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload = quiver.export_base64_v0()
  let link = ["https://q.uiver.app?q=", payload, "&embed"].join("")
  let parsed = @engine.Quiver::parse_base64_share_url(link)

  match parsed.payload {
    Some(value) => inspect(value == payload, content="true")
    None => abort("expected payload")
  }
  inspect(parsed.embed, content="true")
}

///|
test "base64 share url parser merges fragment and query with query priority" {
  let quiver_fragment = @engine.Quiver::new()
  quiver_fragment.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload_fragment = quiver_fragment.export_base64_v0()

  let quiver_query = @engine.Quiver::new()
  quiver_query.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "B", 0, 0)))
  let payload_query = quiver_query.export_base64_v0()

  let link = [
    "https://q.uiver.app/?q=", payload_query, "&r=canvas#q=", payload_fragment, "&r=svg&embed",
  ].join("")

  let parsed = @engine.Quiver::parse_base64_share_url(link)
  match parsed.payload {
    Some(value) => inspect(value == payload_query, content="true")
    None => abort("expected payload")
  }
  // Query `r=canvas` should override fragment `r=svg` and collapse to default `None`.
  inspect(parsed.renderer is None, content="true")
  // `embed` from fragment should still be preserved when query does not override it.
  inspect(parsed.embed, content="true")
}

///|
test "base64 share url parser keeps fragment payload and query macro_url" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload = quiver.export_base64_v0()
  let link = [
    "https://q.uiver.app/?macro_url=https%3A%2F%2Fexample.com%2Fmacros.tex#q=", payload,
    "&embed",
  ].join("")

  let parsed = @engine.Quiver::parse_base64_share_url(link)
  match parsed.payload {
    Some(value) => inspect(value == payload, content="true")
    None => abort("expected payload")
  }
  match parsed.macro_url {
    Some(value) => inspect(value, content="https://example.com/macros.tex")
    None => abort("expected macro_url")
  }
  inspect(parsed.embed, content="true")
}

///|
test "base64 share url parser preserves plus in renderer and macro_url" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload = quiver.export_base64_v0()
  let link = [
    "https://q.uiver.app#r=svg%2Bcanvas&q=", payload, "&macro_url=https%3A%2F%2Fexample.com%2Fa+b.tex",
  ].join("")

  let parsed = @engine.Quiver::parse_base64_share_url(link)
  match parsed.renderer {
    Some(value) => inspect(value, content="svg+canvas")
    None => abort("expected renderer")
  }
  match parsed.macro_url {
    Some(value) => inspect(value, content="https://example.com/a+b.tex")
    None => abort("expected macro_url")
  }
}

///|
test "base64 import share url roundtrip works for full link and payload-only" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))
  let edge = @engine.Edge::new(3, "f", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black())
  quiver.add(@engine.CellData::from_edge(edge))
  quiver.connect(1, 2, 3)

  let link = quiver.export_base64_share_url(
    Some("https://q.uiver.app"),
    Some("https://example.com/macros.tex"),
    renderer="svg",
  )
  let decoded_full = @engine.Quiver::import_base64_share_url(link)
  debug_inspect(decoded_full.all_cell_ids(), content="[1, 2, 3]")

  let payload_only = quiver.export_base64_share_url(None, None)
  let decoded_payload = @engine.Quiver::import_base64_share_url(payload_only)
  debug_inspect(decoded_payload.all_cell_ids(), content="[1, 2, 3]")
}

///|
test "base64 import share url result preserves renderer and macro_url metadata" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let link = quiver.export_base64_share_url(
    Some("https://q.uiver.app"),
    Some("https://example.com/macros.tex"),
    renderer="svg",
  )

  let imported = @engine.Quiver::import_base64_share_url_result(link)
  debug_inspect(imported.quiver.all_cell_ids(), content="[1]")
  match imported.renderer {
    Some(value) => inspect(value, content="svg")
    None => abort("expected renderer")
  }
  match imported.macro_url {
    Some(value) => inspect(value, content="https://example.com/macros.tex")
    None => abort("expected macro_url")
  }
  inspect(imported.embed, content="false")
}

///|
test "base64 import share url result normalises default renderer" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload = quiver.export_base64_v0()
  let link = ["https://q.uiver.app#r=canvas&q=", payload].join("")

  let imported = @engine.Quiver::import_base64_share_url_result(link)
  debug_inspect(imported.quiver.all_cell_ids(), content="[1]")
  inspect(imported.renderer is None, content="true")
  inspect(imported.embed, content="false")
}

///|
test "base64 share reference extraction supports tikz fletcher and html headers" {
  let payload = "abc123"
  let tikz = ["% https://q.uiver.app#q=", payload, "\n\\begin{tikzcd}"].join("")
  let fletcher = ["// https://q.uiver.app#q=", payload, "\n#diagram({})"].join(
    "",
  )
  let html = ["<!-- https://q.uiver.app#q=", payload, " -->\n<iframe></iframe>"].join(
    "",
  )

  match @engine.Quiver::extract_base64_share_reference(tikz) {
    Some(value) =>
      inspect(value, content=["https://q.uiver.app#q=", payload].join(""))
    None => abort("expected tikz reference")
  }
  match @engine.Quiver::extract_base64_share_reference(fletcher) {
    Some(value) =>
      inspect(value, content=["https://q.uiver.app#q=", payload].join(""))
    None => abort("expected fletcher reference")
  }
  match @engine.Quiver::extract_base64_share_reference(html) {
    Some(value) =>
      inspect(value, content=["https://q.uiver.app#q=", payload].join(""))
    None => abort("expected html reference")
  }
}

///|
test "base64 share reference extraction supports wrapped markdown and iframe src" {
  let payload = "abc123"
  let wrapped = [
    "```latex\n", "  % https://q.uiver.app#q=", payload, "\n\\begin{tikzcd}\n```",
  ].join("")
  let iframe_only = [
    "<iframe class=\"quiver-embed\" src=\"https://q.uiver.app#r=svg&q=", payload,
    "&embed\" width=\"400\" height=\"400\"></iframe>",
  ].join("")

  match @engine.Quiver::extract_base64_share_reference(wrapped) {
    Some(value) =>
      inspect(value, content=["https://q.uiver.app#q=", payload].join(""))
    None => abort("expected wrapped reference")
  }
  match @engine.Quiver::extract_base64_share_reference(iframe_only) {
    Some(value) =>
      inspect(
        value,
        content=["https://q.uiver.app#r=svg&q=", payload, "&embed"].join(""),
      )
    None => abort("expected iframe reference")
  }
}

///|
test "base64 share reference extraction supports single-quoted and spaced iframe src" {
  let payload = "abc123"
  let single_quoted = [
    "<iframe src='https://q.uiver.app#r=svg&q=", payload, "&embed'></iframe>",
  ].join("")
  let spaced_assignment = [
    "<iframe class='quiver-embed' src = \"https://q.uiver.app#q=", payload, "&embed\" width='400'></iframe>",
  ].join("")

  match @engine.Quiver::extract_base64_share_reference(single_quoted) {
    Some(value) =>
      inspect(
        value,
        content=["https://q.uiver.app#r=svg&q=", payload, "&embed"].join(""),
      )
    None => abort("expected single-quoted iframe reference")
  }
  match @engine.Quiver::extract_base64_share_reference(spaced_assignment) {
    Some(value) =>
      inspect(
        value,
        content=["https://q.uiver.app#q=", payload, "&embed"].join(""),
      )
    None => abort("expected spaced-assignment iframe reference")
  }
}

///|
test "base64 import share text roundtrip from exporter outputs" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))
  let edge = @engine.Edge::new(3, "f", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black())
  quiver.add(@engine.CellData::from_edge(edge))
  quiver.connect(1, 2, 3)

  let tikz_options = @engine.TikzCdExportOptions::default()
    .with_share_base_url("https://q.uiver.app")
    .with_renderer("svg")
    .with_macro_url("https://example.com/macros.tex")
  let tikz_output = quiver.export_tikz_cd(options=tikz_options)
  let imported_tikz = @engine.Quiver::import_base64_share_text(tikz_output)
  debug_inspect(imported_tikz.quiver.all_cell_ids(), content="[1, 2, 3]")
  match imported_tikz.renderer {
    Some(value) => inspect(value, content="svg")
    None => abort("expected renderer")
  }
  inspect(imported_tikz.embed, content="false")

  let fletcher_options = @engine.FletcherExportOptions::default()
    .with_share_base_url("https://q.uiver.app")
    .with_macro_url("https://example.com/macros.tex")
  let fletcher_output = quiver.export_fletcher(options=fletcher_options)
  let imported_fletcher = @engine.Quiver::import_base64_share_text(fletcher_output)
  debug_inspect(imported_fletcher.quiver.all_cell_ids(), content="[1, 2, 3]")
  match imported_fletcher.macro_url {
    Some(value) => inspect(value, content="https://example.com/macros.tex")
    None => abort("expected macro_url")
  }
  inspect(imported_fletcher.embed, content="false")

  let html_options = @engine.HtmlEmbedExportOptions::default()
    .with_share_base_url("https://q.uiver.app")
    .with_renderer("svg")
  let html_settings = @engine.HtmlEmbedExportSettings::default("https://q.uiver.app")
  let html_output = quiver.export_html_embed(
    html_settings,
    options=html_options,
  )
  let imported_html = @engine.Quiver::import_base64_share_text(html_output)
  debug_inspect(imported_html.quiver.all_cell_ids(), content="[1, 2, 3]")
  match imported_html.renderer {
    Some(value) => inspect(value, content="svg")
    None => abort("expected renderer")
  }
  inspect(imported_html.embed, content="false")
}

///|
test "base64 import share text works from wrapped markdown and iframe-only source" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload = quiver.export_base64_v0()

  let wrapped = [
    "```latex\n", "  % https://q.uiver.app#q=", payload, "\n\\begin{tikzcd}\n```",
  ].join("")
  let imported_wrapped = @engine.Quiver::import_base64_share_text(wrapped)
  debug_inspect(imported_wrapped.quiver.all_cell_ids(), content="[1]")
  inspect(imported_wrapped.embed, content="false")

  let iframe_only = [
    "<iframe class=\"quiver-embed\" src=\"https://q.uiver.app#r=svg&q=", payload,
    "&embed\" width=\"400\" height=\"400\"></iframe>",
  ].join("")
  let imported_iframe = @engine.Quiver::import_base64_share_text(iframe_only)
  debug_inspect(imported_iframe.quiver.all_cell_ids(), content="[1]")
  match imported_iframe.renderer {
    Some(value) => inspect(value, content="svg")
    None => abort("expected renderer")
  }
  inspect(imported_iframe.embed, content="true")
}

///|
test "base64 import share text supports single-quoted and spaced iframe src" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  let payload = quiver.export_base64_v0()

  let single_quoted = [
    "<iframe src='https://q.uiver.app#r=svg&q=", payload, "&embed'></iframe>",
  ].join("")
  let imported_single = @engine.Quiver::import_base64_share_text(single_quoted)
  debug_inspect(imported_single.quiver.all_cell_ids(), content="[1]")
  match imported_single.renderer {
    Some(value) => inspect(value, content="svg")
    None => abort("expected renderer")
  }
  inspect(imported_single.embed, content="true")

  let spaced_assignment = [
    "<iframe class='quiver-embed' src = \"https://q.uiver.app#q=", payload, "&embed\" width='400'></iframe>",
  ].join("")
  let imported_spaced = @engine.Quiver::import_base64_share_text(spaced_assignment)
  debug_inspect(imported_spaced.quiver.all_cell_ids(), content="[1]")
  inspect(imported_spaced.embed, content="true")
}

///|
test "panic base64 import share url without payload" {
  ignore(@engine.Quiver::import_base64_share_url("https://q.uiver.app"))
}

///|
test "panic base64 v0 import rejects non-integer colour components" {
  let encoded = base64_encode_json("[0,1,[0,0,\"A\",[30.5,60,60]]]")
  ignore(@engine.Quiver::import_base64_v0(encoded))
}
