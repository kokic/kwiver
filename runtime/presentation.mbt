///|
#export_name("ffi_runtime_colour_name")
pub fn ffi_runtime_colour_name(
  h : Double,
  s : Double,
  l : Double,
  a : Double,
) -> String {
  let suffix = match (a, s, l) {
    (0.0, _, _) => return "transparent"
    (1.0, _, 0.0) => return "black"
    (1.0, _, 100.0) => return "white"
    (1.0, 100.0, 50.0) => ""
    (1.0, 60.0, 60.0) => " chalk"
    _ => return ""
  }
  let name = match h {
    0.0 => "red"
    30.0 => "orange"
    60.0 => "yellow"
    120.0 => "green"
    180.0 => "aqua"
    240.0 => "blue"
    270.0 => "purple"
    300.0 => "magenta"
    _ => return ""
  }
  name + suffix
}

///|
// The colour wheel samples fractional hues and saturations, unlike stored colours.
#export_name("ffi_runtime_colour_rgba")
pub fn ffi_runtime_colour_rgba(
  h : Double,
  s : Double,
  l : Double,
  a : Double,
) -> FixedArray[Int32] {
  let light = l / 100.0
  let chroma = s / 100.0 * light.min(1.0 - light)
  fn channel(n : Double) -> Int32 {
    let k = (n + h / 30.0) % 12.0
    let f = light - chroma * (k - 3.0).min(9.0 - k).min(1.0).max(-1.0)
    (f * 255.0 + 0.5).floor().to_int()
  }
  [channel(0.0), channel(8.0), channel(4.0), (a + 0.5).floor().to_int()]
}

///|
#export_name("ffi_runtime_colour_equal")
pub fn ffi_runtime_colour_equal(
  h : Int32,
  s : Int32,
  l : Int32,
  a : Double,
  h2 : Int32,
  s2 : Int32,
  l2 : Int32,
  a2 : Double,
) -> Bool {
  @engine.Colour::new(h, s, l, a).same_as(@engine.Colour::new(h2, s2, l2, a2))
}

///|
#export_name("ffi_runtime_colour_is_not_black")
pub fn ffi_runtime_colour_is_not_black(
  h : Int32,
  s : Int32,
  l : Int32,
  a : Double,
) -> Bool {
  @engine.Colour::new(h, s, l, a).is_not_black()
}

///|
#export_name("ffi_runtime_colour_json")
pub fn ffi_runtime_colour_json(
  h : Double,
  s : Double,
  l : Double,
  a : Double,
) -> FixedArray[Double] {
  if a == 1.0 {
    [h, s, l]
  } else {
    [h, s, l, a]
  }
}

///|
#export_name("ffi_runtime_url_parameters")
pub fn ffi_runtime_url_parameters(fragment : String, query : String) -> String {
  // Preserve raw Base64 and distinguish a bare flag from a key with an empty value.
  let pairs : Array[Json] = []
  for part in [fragment, query] {
    for pair in part[part.length().min(1):].split("&") {
      let values = match pair.split_once("=") {
        Some((key, value)) => [key, value]
        None if !pair.is_empty() => [pair]
        None => continue
      }
      pairs.push(Json::array(values.map(v => Json::string(v.to_owned()))))
    }
  }
  Json::array(pairs).stringify()
}

///|
#export_name("ffi_runtime_format_supported")
pub fn ffi_runtime_format_supported(format : String, importing : Bool) -> Bool {
  match format {
    "tikz-cd" => true
    "fletcher" | "base64" | "html" => !importing
    _ => false
  }
}

///|
fn import_caret(text : String, line : Int32, column : Int32) -> Int32? {
  if line < 1 || column < 1 {
    return None
  }
  let mut start = 0
  for index, row in text.split("\n") {
    if index + 1 == line {
      return Some(start + (column - 1).min(row.length()))
    }
    start += row.length() + 1
  }
  None
}

///|
#export_name("ffi_runtime_import_diagnostic")
pub fn ffi_runtime_import_diagnostic(
  text : String,
  kind : String,
  detail : String,
  line : Int32,
  column : Int32,
) -> String {
  let title = match kind {
    "syntax" => "tikz-cd syntax error"
    "option" => "unsupported tikz-cd option"
    "reference" => "invalid tikz-cd reference"
    "base64" => "invalid share/base64 input"
    _ => "tikz-cd import error"
  }
  let suffix = if line > 0 || column > 0 {
    " (line \{line.max(0)}, column \{column.max(0)})"
  } else {
    ""
  }
  fn coordinate(n : Int32) -> Json {
    if n > 0 {
      Json::number(n.to_double())
    } else {
      Json::null()
    }
  }
  Json::object({
    "kind": Json::string(if kind.is_empty() { "tikz" } else { kind }),
    "message": Json::string("\{title}: \{detail}\{suffix}"),
    "line": coordinate(line),
    "column": coordinate(column),
    "caret": match import_caret(text, line, column) {
      Some(caret) => Json::number(caret.to_double())
      None => Json::null()
    },
  }).stringify()
}
