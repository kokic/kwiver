///|
#export_name("ffi_runtime_editor_selection")
pub fn ffi_runtime_editor_selection(
  session : BrowserDemoSession,
) -> FixedArray[Int32] {
  FixedArray::from_array(session.runtime.selected_ids)
}

///|
#export_name("ffi_runtime_select_cells")
pub fn ffi_runtime_select_cells(
  session : BrowserDemoSession,
  ids : FixedArray[Int32],
  replace : Bool,
) -> FixedArray[Int32] {
  let runtime = session.runtime
  let selected = if replace { [] } else { runtime.selection() }
  let seen : Map[Int32, Bool] = Map([])
  for id in selected {
    seen[id] = true
  }
  for id in ids {
    if !seen.contains(id) && runtime.adapter.quiver.contains_cell(id) {
      selected.push(id)
      seen[id] = true
    }
  }
  runtime.selected_ids = selected
  FixedArray::from_array(selected)
}

///|
#export_name("ffi_runtime_deselect_cell")
pub fn ffi_runtime_deselect_cell(
  session : BrowserDemoSession,
  id : Int32,
) -> FixedArray[Int32] {
  session.runtime.selected_ids.retain(selected => selected != id)
  ffi_runtime_editor_selection(session)
}
