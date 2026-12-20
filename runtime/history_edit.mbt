///|
// Share immutable cells with history. A share-link roundtrip would renumber
// cells and translate the diagram to the origin.
pub struct HistoryCells {
  priv cells : Array[@engine.CellData]
}

///|
#export_name("ffi_runtime_history_capture")
pub fn ffi_runtime_history_capture(
  session : BrowserDemoSession,
  ids : FixedArray[Int32],
) -> HistoryCells {
  let requested : Map[Int32, Bool] = Map([])
  for id in ids {
    requested[id] = true
  }
  {
    cells: session.runtime
    .all_cells()
    .filter(cell => requested.contains(cell.id())),
  }
}

///|
#export_name("ffi_runtime_history_restore")
pub fn ffi_runtime_history_restore(
  session : BrowserDemoSession,
  saved : HistoryCells,
) -> FixedArray[Int32] {
  let graph = session.runtime.adapter.quiver
  for cell in saved.cells {
    if graph.contains_cell(cell.id()) {
      return []
    }
  }
  for cell in saved.cells {
    graph.add(cell)
  }
  for cell in saved.cells {
    if cell is @engine.CellData::Edge(edge) {
      graph.connect(edge.source, edge.target, edge.cell.id)
    }
  }
  FixedArray::makei(saved.cells.length(), i => saved.cells[i].id())
}

///|
#export_name("ffi_runtime_history_delete")
pub fn ffi_runtime_history_delete(
  session : BrowserDemoSession,
  saved : HistoryCells,
  when : Int32,
) -> FixedArray[Int32] {
  // Capture order is topological. Delete dependents before their endpoints.
  let removed = []
  for i = saved.cells.length() - 1; i >= 0; i = i - 1 {
    let id = saved.cells[i].id()
    for deleted in session.runtime.remove(id, when) {
      removed.push(deleted)
    }
  }
  FixedArray::from_array(removed)
}

///|
priv enum HistoryEdit {
  Move(Int32, Int32, Int32)
  Label(Int32, String)
  LabelColour(Int32, @engine.Colour)
  Options(Int32, @engine.EdgeOptions)
  Reverse(Int32)
  Flip(Int32, Bool)
}

///|
fn BrowserRuntime::history_edits(
  self : BrowserRuntime,
  kind : String,
  changes : Array[(Int32, Json)],
) -> Array[HistoryEdit] raise {
  let edits = []
  let cells = self.all_cells()
  for change in changes {
    let (id, value) = change
    guard self.adapter.quiver.contains_cell(id) else {
      fail("Unknown cell \{id}")
    }
    match kind {
      "move" => {
        let (x, y) : (Int32, Int32) = @json.from_json(value)
        edits.push(Move(id, x, y))
      }
      "label" => edits.push(Label(id, @json.from_json(value)))
      "label_colour" =>
        edits.push(LabelColour(id, runtime_dispatch_colour_from_json(value)))
      _ => {
        guard runtime_find_edge(cells, id) is Some((source, target, options)) else {
          fail("Expected an edge: \{id}")
        }
        let loop_edge = source == target
        match kind {
          "reverse" => edits.push(Reverse(id))
          "flip" | "flip labels" => edits.push(Flip(id, kind == "flip"))
          "edge_alignment" => {
            let alignment = options.edge_alignment
            let next = match value {
              "source" => options.with_edge_alignment_source(!alignment.source)
              "target" => options.with_edge_alignment_target(!alignment.target)
              _ => fail("Unknown endpoint")
            }
            edits.push(Options(id, next))
          }
          "length" => {
            let (left, right) : (Int32, Int32) = @json.from_json(value)
            edits.push(Options(id, options.with_shorten(left, 100 - right)))
          }
          "label_alignment"
          | "label_position"
          | "offset"
          | "curve"
          | "radius"
          | "angle"
          | "level"
          | "colour"
          | "style" => {
            if (kind == "curve" && loop_edge) ||
              ((kind == "radius" || kind == "angle") && !loop_edge) {
              continue
            }
            let patch : Map[String, Json] = Map([])
            patch[kind] = value
            edits.push(
              Options(id, runtime_patch_edge_options_from_map(options, patch)),
            )
          }
          _ => fail("Unknown history edit: \{kind}")
        }
      }
    }
  }
  edits
}

///|
#export_name("ffi_runtime_history_edit")
pub fn ffi_runtime_history_edit(
  session : BrowserDemoSession,
  kind : String,
  input : String,
) -> Bool {
  let runtime = session.runtime
  let edits = runtime.history_edits(kind, @json.from_json(@json.parse(input))) catch {
    _ => return false
  }
  edits.every(edit => {
    match edit {
      Move(id, x, y) => runtime.move_vertex(id, x, y)
      Label(id, text) => runtime.set_label(id, text)
      LabelColour(id, colour) => runtime.set_label_colour(id, colour)
      Options(id, options) => runtime.set_edge_options(id, options)
      Reverse(id) => runtime.reverse_edge(id)
      Flip(id, arrow) => runtime.flip_edge(id, arrow)
    }
  })
}
