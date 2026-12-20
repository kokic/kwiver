///|
fn connection_optional_id(id : Int32) -> Int32? {
  if id == -1 {
    None
  } else {
    Some(id)
  }
}

///|
#export_name("ffi_runtime_connection_valid")
pub fn ffi_runtime_connection_valid(
  session : BrowserDemoSession,
  source : Int32,
  target : Int32,
  reconnect : Int32,
) -> Bool {
  session.runtime.adapter.quiver.valid_connection(
    source,
    connection_optional_id(target),
    connection_optional_id(reconnect),
  )
}

///|
#export_name("ffi_runtime_connection_preview_json")
pub fn ffi_runtime_connection_preview_json(
  session : BrowserDemoSession,
  source : Int32,
  target : Int32,
  reconnect : Int32,
  was_loop : Bool,
  past_threshold : Bool,
) -> String {
  let (level, loop_mode, shape) = session.runtime.adapter.quiver.connection_preview(
    source,
    connection_optional_id(target),
    connection_optional_id(reconnect),
    was_loop,
    past_threshold,
  )
  let shape = match shape {
    Arc => "arc"
    Bezier => "bezier"
  }
  Json::object({
    "level": @json.to_json(level),
    "loop": Json::boolean(loop_mode),
    "shape": Json::string(shape),
  }).stringify()
}
