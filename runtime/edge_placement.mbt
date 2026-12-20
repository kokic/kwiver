///|
#export_name("ffi_runtime_default_edge_options")
pub fn ffi_runtime_default_edge_options() -> String {
  runtime_edge_options_json(@engine.EdgeOptions::default()).stringify()
}

///|
#export_name("ffi_runtime_edge_style")
pub fn ffi_runtime_edge_style(
  source_x : Double,
  source_y : Double,
  target_x : Double,
  target_y : Double,
  is_arc : Bool,
  curve : Int32,
  radius : Int32,
  angle : Int32,
  offset : Int32,
  label_position : Int32,
  shorten_source : Int32,
  shorten_target : Int32,
  start : Double,
  end : Double,
) -> @geometry.EdgeStyleMetrics {
  let options = runtime_arrow_options(is_arc, curve, radius, angle, offset)
    .with_label_position(label_position)
    .with_shorten(shorten_source, shorten_target)
  @geometry.ArrowCurveModel::new(
    @engine.Point::new(source_x, source_y),
    @engine.Point::new(target_x, target_y),
    options,
  ).style_metrics(start, end)
}

///|
#export_name("ffi_runtime_edge_anchors")
pub fn ffi_runtime_edge_anchors(
  frame : @geometry.ArrowFrame,
  x : Double,
  y : Double,
  height : Double,
  shift : Double,
  start : Double,
  end : Double,
) -> @geometry.EdgeAnchors {
  frame.anchors(@engine.Point::new(x, y), height, shift, start, end)
}
