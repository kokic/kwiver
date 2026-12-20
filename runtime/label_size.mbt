///|
#export_name("ffi_runtime_label_size")
pub fn ffi_runtime_label_size(
  is_vertex : Bool,
  width : Double,
  height : Double,
  default_cell_size : Double,
) -> String {
  let (w, h) = @geometry.ArrowLayoutConfig::default().label_size(
    is_vertex, width, height, default_cell_size,
  )
  Json::array([Json::number(w), Json::number(h)]).stringify()
}
