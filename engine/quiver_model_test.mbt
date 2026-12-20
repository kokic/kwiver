///|
fn sort_ids(ids : Array[Int32]) -> Array[Int32] {
  let out = ids.copy()
  out.sort()
  out
}

///|
fn cell_ids(cells : Array[@engine.CellData]) -> Array[Int32] {
  let ids = cells.map(cell => cell.id())
  sort_ids(ids)
}

///|
test "quiver add and contains" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  inspect(quiver.contains_cell(1), content="true")
  inspect(quiver.all_cell_ids().length(), content="1")
  debug_inspect(cell_ids(quiver.all_cells()), content="[1]")
}

///|
test "quiver remove cascades through dependencies" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))
  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(3, "f", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black()),
    ),
  )

  quiver.connect(1, 2, 3)

  debug_inspect(sort_ids(quiver.remove(1, 5)), content="[1, 3]")
  inspect(quiver.contains_cell(1), content="false")
  inspect(quiver.contains_cell(3), content="false")

  quiver.flush(5)
  debug_inspect(sort_ids(quiver.all_cell_ids()), content="[2]")
  debug_inspect(cell_ids(quiver.all_cells()), content="[2]")
}

///|
test "quiver transitive closures" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(2, "B", 1, 0)))
  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(3, "f", 1, 2, @engine.EdgeOptions::at_level(1), @engine.Colour::black()),
    ),
  )
  quiver.add(
    @engine.CellData::from_edge(
      @engine.Edge::new(4, "alpha", 3, 2, @engine.EdgeOptions::at_level(2), @engine.Colour::black()),
    ),
  )

  quiver.connect(1, 2, 3)
  quiver.connect(3, 2, 4)

  debug_inspect(sort_ids(quiver.transitive_dependencies([1])), content="[1, 3, 4]")
  debug_inspect(
    sort_ids(quiver.transitive_dependencies([3], exclude_roots=true)),
    content="[4]",
  )
  debug_inspect(
    sort_ids(quiver.transitive_reverse_dependencies([4])),
    content="[1, 2, 3, 4]",
  )
  debug_inspect(sort_ids(quiver.connected_components([1])), content="[1, 2, 3, 4]")
}

///|
test "quiver next_available_id skips occupied ids and reuses flushed ids" {
  let quiver = @engine.Quiver::new()
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(1, "A", 0, 0)))
  quiver.add(@engine.CellData::from_vertex(@engine.Vertex::new_black(3, "B", 1, 0)))

  inspect(quiver.next_available_id(), content="2")
  inspect(quiver.next_available_id(start=3), content="4")

  ignore(quiver.remove(1, 10))
  inspect(quiver.next_available_id(start=1), content="2")

  quiver.flush(10)
  inspect(quiver.next_available_id(start=1), content="1")
}
