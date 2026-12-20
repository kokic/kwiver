///|
pub struct HtmlEmbedExportSettings {
  base_url : String
  fixed_size : Bool
  width : Int32
  height : Int32
  diagram_width : Int32
  diagram_height : Int32
  embed_padding : Int32
}

///|
pub struct HtmlEmbedExportOptions {
  share_base_url : String?
  macro_url : String?
  macro_text : String?
  renderer : String?
  dark_theme : Bool
  scale : Double
}

///|
pub fn HtmlEmbedExportSettings::default(
  base_url : String,
) -> HtmlEmbedExportSettings {
  {
    base_url,
    fixed_size: false,
    width: 400,
    height: 400,
    diagram_width: 400,
    diagram_height: 400,
    embed_padding: 24,
  }
}

///|
pub fn HtmlEmbedExportOptions::default() -> HtmlEmbedExportOptions {
  {
    share_base_url: None,
    macro_url: None,
    macro_text: None,
    renderer: None,
    dark_theme: false,
    scale: 0.0,
  }
}

///|
pub fn HtmlEmbedExportOptions::with_share_base_url(
  self : HtmlEmbedExportOptions,
  base_url : String,
) -> HtmlEmbedExportOptions {
  { ..self, share_base_url: Some(base_url) }
}

///|
pub fn HtmlEmbedExportOptions::without_share_base_url(
  self : HtmlEmbedExportOptions,
) -> HtmlEmbedExportOptions {
  { ..self, share_base_url: None }
}

///|
pub fn HtmlEmbedExportOptions::with_macro_url(
  self : HtmlEmbedExportOptions,
  macro_url : String,
) -> HtmlEmbedExportOptions {
  { ..self, macro_url: Some(macro_url) }
}

///|
pub fn HtmlEmbedExportOptions::without_macro_url(
  self : HtmlEmbedExportOptions,
) -> HtmlEmbedExportOptions {
  { ..self, macro_url: None }
}

///|
pub fn HtmlEmbedExportOptions::with_macro_text(
  self : HtmlEmbedExportOptions,
  macro_text : String,
) -> HtmlEmbedExportOptions {
  { ..self, macro_text: Some(macro_text) }
}

///|
pub fn HtmlEmbedExportOptions::with_renderer(
  self : HtmlEmbedExportOptions,
  renderer : String,
) -> HtmlEmbedExportOptions {
  { ..self, renderer: Some(renderer) }
}

///|
pub fn HtmlEmbedExportOptions::without_renderer(
  self : HtmlEmbedExportOptions,
) -> HtmlEmbedExportOptions {
  { ..self, renderer: None }
}

///|
pub fn HtmlEmbedExportOptions::with_dark_theme(
  self : HtmlEmbedExportOptions,
) -> HtmlEmbedExportOptions {
  { ..self, dark_theme: true }
}

///|
/// Sets the log2 zoom for the iframe. Zero leaves the diagram fitted to the frame.
pub fn HtmlEmbedExportOptions::with_scale(
  self : HtmlEmbedExportOptions,
  scale : Double,
) -> HtmlEmbedExportOptions {
  { ..self, scale, }
}

///|
pub fn HtmlEmbedExportSettings::with_fixed_size(
  self : HtmlEmbedExportSettings,
  width : Int32,
  height : Int32,
) -> HtmlEmbedExportSettings {
  {
    base_url: self.base_url,
    fixed_size: true,
    width: if width < 1 {
      1
    } else {
      width
    },
    height: if height < 1 {
      1
    } else {
      height
    },
    diagram_width: self.diagram_width,
    diagram_height: self.diagram_height,
    embed_padding: self.embed_padding,
  }
}

///|
pub fn HtmlEmbedExportSettings::with_dynamic_size(
  self : HtmlEmbedExportSettings,
  diagram_width : Int32,
  diagram_height : Int32,
  embed_padding~ : Int32 = 24,
) -> HtmlEmbedExportSettings {
  {
    base_url: self.base_url,
    fixed_size: false,
    width: self.width,
    height: self.height,
    diagram_width: if diagram_width < 0 {
      0
    } else {
      diagram_width
    },
    diagram_height: if diagram_height < 0 {
      0
    } else {
      diagram_height
    },
    embed_padding: if embed_padding < 0 {
      0
    } else {
      embed_padding
    },
  }
}

///|
fn html_embed_url(
  quiver : Quiver,
  settings : HtmlEmbedExportSettings,
  options : HtmlEmbedExportOptions,
  browser_share : Bool,
) -> String {
  let share_base_url = match options.share_base_url {
    Some(url) => Some(url)
    None => Some(settings.base_url)
  }
  quiver.export_base64_share_url(
    share_base_url,
    options.macro_url,
    macro_text?=options.macro_text,
    renderer?=options.renderer,
    browser_share~,
  )
}

///|
fn html_embed_share_reference(input : String) -> String {
  for line in input.split("\n") {
    if base64_extract_iframe_src_reference(line) is Some(src) {
      return src
    }
  }
  Quiver::extract_base64_share_reference(input).unwrap_or(input)
}

///|
pub fn Quiver::export_html_embed(
  self : Quiver,
  settings : HtmlEmbedExportSettings,
  options~ : HtmlEmbedExportOptions = HtmlEmbedExportOptions::default(),
  browser_share~ : Bool = false,
) -> String {
  let url = html_embed_url(self, settings, options, browser_share)
  let embed = if url.contains("#") { "&embed" } else { "#embed" }
  let theme = if options.dark_theme { "&theme=dark" } else { "" }
  let scale = if options.scale == 0.0 { "" } else { "&scale=\{options.scale}" }
  let (width, height) = if settings.fixed_size {
    (settings.width, settings.height)
  } else {
    (
      settings.diagram_width + 2 * settings.embed_padding,
      settings.diagram_height + 2 * settings.embed_padding,
    )
  }
  [
    "<!-- ",
    url,
    " -->\n<iframe class=\"quiver-embed\" src=\"",
    url,
    embed,
    theme,
    scale,
    "\" width=\"",
    width.to_string(),
    "\" height=\"",
    height.to_string(),
    "\" style=\"border-radius: 8px; border: none;\"></iframe>",
  ].join("")
}

///|
pub fn Quiver::import_html_embed_result(
  input : String,
  default_renderer~ : String = "canvas",
) -> Base64ShareImportResult raise {
  Quiver::import_base64_share_url_result(
    html_embed_share_reference(input),
    default_renderer~,
  )
}

///|
pub fn Quiver::import_html_embed(
  input : String,
  default_renderer~ : String = "canvas",
) -> Quiver raise {
  Quiver::import_html_embed_result(input, default_renderer~).quiver
}
