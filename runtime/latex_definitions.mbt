///|
#export_name("ffi_runtime_latex_definitions")
pub fn ffi_runtime_latex_definitions(text : String) -> String {
  let definitions = @engine.parse_latex_definitions(text)
  let macros = definitions.macros.map((_, body) => {
    runtime_optional_string_json(body)
  })
  let colours = [
    for name, c in definitions.colours => (name, c.h, c.s, c.l, c.a)
  ]
  Json::object({
    "macros": Json::object(macros),
    "colours": @json.to_json(colours),
    "warnings": @json.to_json(definitions.warnings),
  }).stringify()
}
