///|
priv enum MathRenderer {
  Katex
  Typst
}

///|
fn MathRenderer::parse(name : String) -> MathRenderer {
  match name {
    "typst" => Typst
    _ => Katex
  }
}

///|
fn MathRenderer::name(self : MathRenderer) -> String {
  match self {
    Katex => "katex"
    Typst => "typst"
  }
}

///|
fn MathRenderer::default_label(self : MathRenderer) -> String {
  match self {
    Katex => "\\bullet"
    Typst => "bullet"
  }
}

///|
#export_name("ffi_runtime_math_renderer")
pub fn ffi_runtime_math_renderer(name : String) -> String {
  let renderer = MathRenderer::parse(name)
  Json::object({
    "name": Json::string(renderer.name()),
    "default_label": Json::string(renderer.default_label()),
  }).stringify()
}

///|
fn BrowserRuntime::switch_renderer(
  self : BrowserRuntime,
  from : MathRenderer,
  to : MathRenderer,
) -> Array[Int32] {
  let old_label = from.default_label()
  let new_label = to.default_label()
  if old_label == new_label {
    return []
  }
  let batch = @engine.QuiverUiMutationBatch::default()
  for cell in self.all_cells() {
    if cell is @engine.CellData::Vertex(vertex) &&
      vertex.cell.label == old_label {
      batch.labels.push(
        @engine.QuiverUiSetLabelPatch::new(vertex.cell.id, new_label),
      )
    }
  }
  if batch.labels.is_empty() {
    return []
  }
  let results = self.apply_mutation_batch(batch).label_results
  let changed : Array[Int32] = []
  for i, patch in batch.labels {
    if results[i] {
      changed.push(patch.cell_id)
    }
  }
  changed
}

///|
fn browser_renderer_name(name : String?) -> String {
  match name {
    Some(raw) => MathRenderer::parse(raw).name()
    None => @engine.BROWSER_DEFAULT_RENDERER
  }
}
