///|
#export_name("ffi_runtime_share_url")
pub fn ffi_runtime_share_url(
  prefix : String,
  payload : String,
  renderer : String,
  macro_text : String,
  macro_url : String,
) -> String {
  let text = if macro_text.is_empty() { None } else { Some(macro_text) }
  let url = if macro_url.is_empty() { None } else { Some(macro_url) }
  @engine.encode_base64_share_url(
    prefix,
    payload,
    Some(MathRenderer::parse(renderer).name()),
    text,
    url,
    default_renderer=@engine.BROWSER_DEFAULT_RENDERER,
  )
}

///|
#export_name("ffi_runtime_parse_share_url")
pub fn ffi_runtime_parse_share_url(input : String) -> String {
  let parts = @engine.parse_browser_share_url(input)
  Json::object({
    "payload": runtime_optional_string_json(parts.payload),
    "renderer": runtime_optional_string_json(
      parts.renderer.map(name => MathRenderer::parse(name).name()),
    ),
    "macro_text": runtime_optional_string_json(parts.macro_text),
    "macro_url": runtime_optional_string_json(parts.macro_url),
    "embed": Json::boolean(parts.embed),
  }).stringify()
}
