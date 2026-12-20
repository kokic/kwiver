///|
const MaxConnectionLevel = 4

///|
fn Quiver::connection_is_loop(self : Quiver, id : Int32) -> Bool {
  match self.cells.get(id) {
    Some(Edge(edge)) => edge.source == edge.target
    _ => false
  }
}

///|
fn Quiver::connection_level(
  self : Quiver,
  source : Int32,
  target : Int32?,
) -> Int32 {
  let target_level = match target {
    Some(id) => self.cell_level_or_default(id)
    None => 0
  }
  Int32::max(self.cell_level_or_default(source), target_level) + 1
}

///|
pub fn Quiver::valid_connection(
  self : Quiver,
  source : Int32,
  target : Int32?,
  reconnect : Int32?,
) -> Bool {
  if !self.contains_cell(source) {
    return false
  }
  if target is Some(id) {
    if !self.contains_cell(id) {
      return false
    }
    if source == id {
      return self.cell_level_or_default(source) == 0
    }
    if self.connection_is_loop(id) {
      return false
    }
  }
  if self.connection_is_loop(source) ||
    self.connection_level(source, target) > MaxConnectionLevel {
    return false
  }
  guard reconnect is Some(root) else { return true }
  guard target is Some(id) else {
    return self
      .transitive_dependencies([root], exclude_roots=true)
      .every(cell => self.cell_level_or_default(cell) <= MaxConnectionLevel)
  }
  if id == root {
    return false
  }
  // Reversing the endpoints preserves the dependency closure and every level.
  guard self.preview_reconnect_plan(root, source, id) is Some(plan) else {
    return false
  }
  plan.edges.every(edge => {
    edge.cell.id != id && edge.cell.level <= MaxConnectionLevel
  })
}

///|
pub fn Quiver::connection_preview(
  self : Quiver,
  source : Int32,
  target : Int32?,
  reconnect : Int32?,
  was_loop : Bool,
  past_threshold : Bool,
) -> (Int32, Bool, EdgeShape) {
  let level = self.connection_level(source, target)
  if reconnect is Some(root) && self.cells.get(root) is Some(Edge(edge)) {
    let shape = quiver_preview_root_shape(
      edge,
      source,
      target.unwrap_or(source),
    )
    let preview_level = if target is None { edge.cell.level } else { level }
    return (preview_level, shape is Arc, shape)
  }
  let at_source = target is None || target == Some(source)
  let loop_mode = was_loop || (level == 1 && past_threshold)
  let shape = if loop_mode && at_source {
    EdgeShape::Arc
  } else {
    EdgeShape::Bezier
  }
  (level, loop_mode, shape)
}
