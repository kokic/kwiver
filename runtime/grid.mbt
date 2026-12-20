///|
struct GridAxis {
  minimum : Double
  sizes : Map[Int32, Double]
}

///|
#export_name("ffi_runtime_grid_axis")
pub fn ffi_runtime_grid_axis(minimum : Double) -> GridAxis {
  { minimum, sizes: {}, }
}

///|
fn GridAxis::size(self : GridAxis, index : Int32) -> Double {
  self.sizes.get_or_default(index, self.minimum)
}

///|
#export_name("ffi_runtime_grid_size")
pub fn ffi_runtime_grid_size(axis : GridAxis, index : Double) -> Double {
  if index == index.trunc() {
    axis.size(index.to_int())
  } else {
    axis.minimum
  }
}

///|
fn GridAxis::locate(self : GridAxis, pixel : Double) -> (Int32, Double) {
  let mut rest = pixel
  let mut index = 0
  if pixel < 0.0 {
    // A negative boundary belongs to the cell farther from the origin.
    while rest <= 0.0 {
      index -= 1
      rest += self.size(index)
    }
  } else {
    while rest > 0.0 {
      let size = self.size(index)
      if rest < size {
        break
      }
      rest -= size
      index += 1
    }
  }
  (index, pixel - rest)
}

///|
#export_name("ffi_runtime_grid_locate")
pub fn ffi_runtime_grid_locate(
  cols : GridAxis,
  rows : GridAxis,
  x : Double,
  y : Double,
) -> FixedArray[Double] {
  let (col, left) = cols.locate(x)
  let (row, top) = rows.locate(y)
  [col.to_double(), left, row.to_double(), top]
}

///|
fn GridAxis::span(self : GridAxis, start : Int32, end : Int32) -> Double {
  let mut length = 0.0
  for i = start; i < end; i = i + 1 {
    length += self.size(i)
  }
  length
}

///|
fn GridAxis::offset(self : GridAxis, position : Double) -> Double {
  let whole = position.trunc()
  let origin = if position < 0.0 {
    -self.span(whole.to_int(), 0)
  } else {
    self.span(0, whole.to_int())
  }
  origin + self.size(position.floor().to_int()) * (position - whole)
}

///|
#export_name("ffi_runtime_grid_offset")
pub fn ffi_runtime_grid_offset(
  cols : GridAxis,
  rows : GridAxis,
  x : Double,
  y : Double,
  centre : Bool,
) -> FixedArray[Double] {
  let left = cols.offset(x)
  let top = rows.offset(y)
  if centre {
    [
      left + ffi_runtime_grid_size(cols, x) / 2.0,
      top + ffi_runtime_grid_size(rows, y) / 2.0,
    ]
  } else {
    [left, top]
  }
}

///|
#export_name("ffi_runtime_grid_centre")
pub fn ffi_runtime_grid_centre(
  cols : GridAxis,
  rows : GridAxis,
  x : Double,
  y : Double,
) -> FixedArray[Double] {
  [ffi_runtime_grid_size(cols, x) / 2.0, ffi_runtime_grid_size(rows, y) / 2.0]
}

///|
#export_name("ffi_runtime_grid_focus")
pub fn ffi_runtime_grid_focus(
  cols : GridAxis,
  rows : GridAxis,
  x : Double,
  y : Double,
  border : Double,
) -> FixedArray[Double] {
  let height = ffi_runtime_grid_size(rows, y) - border
  [
    cols.offset(x),
    rows.offset(y),
    ffi_runtime_grid_size(cols, x) - border,
    height,
    height / 2.0,
  ]
}

///|
#export_name("ffi_runtime_grid_event")
pub fn ffi_runtime_grid_event(
  x : Double,
  y : Double,
  width : Double,
  height : Double,
  view_x : Double,
  view_y : Double,
  zoom : Double,
) -> FixedArray[Double] {
  let scale = @math.pow(2.0, zoom)
  [(x - width / 2.0) / scale + view_x, (y - height / 2.0) / scale + view_y]
}

///|
fn GridAxis::resize(
  self : GridAxis,
  groups : FixedArray[FixedArray[Double]],
) -> (Bool, Double) {
  let mut changed = false
  let mut shift = 0.0
  for group in groups {
    // The first entry is the axis index; an empty tail releases its last constraint.
    let index = group[0].to_int()
    let mut largest = 0.0
    for i = 1; i < group.length(); i = i + 1 {
      largest = largest.max(group[i])
    }
    let size = self.minimum.max(largest + self.minimum / 2.0)
    let delta = size - self.size(index)
    if delta != 0.0 {
      self.sizes[index] = size
      changed = true
      shift += if index < 0 { -delta / 2.0 } else { delta / 2.0 }
    }
  }
  (changed, shift)
}

///|
#export_name("ffi_runtime_grid_resize")
pub fn ffi_runtime_grid_resize(
  cols : GridAxis,
  rows : GridAxis,
  widths : FixedArray[FixedArray[Double]],
  heights : FixedArray[FixedArray[Double]],
) -> FixedArray[Double] {
  let (changed_x, dx) = cols.resize(widths)
  let (changed_y, dy) = rows.resize(heights)
  if changed_x || changed_y {
    [dx, dy]
  } else {
    []
  }
}

///|
#export_name("ffi_runtime_grid_diagram")
pub fn ffi_runtime_grid_diagram(
  cols : GridAxis,
  rows : GridAxis,
  left : Int32,
  top : Int32,
  right : Int32,
  bottom : Int32,
) -> FixedArray[Double] {
  [cols.span(left, right + 1), rows.span(top, bottom + 1)]
}

///|
#export_name("ffi_runtime_grid_fit")
pub fn ffi_runtime_grid_fit(
  width : Double,
  height : Double,
  padding : Double,
  diagram_width : Double,
  diagram_height : Double,
) -> Double {
  let w = width - padding * 2.0
  let h = height - padding * 2.0
  if w > 0.0 && h > 0.0 {
    @math.log2((w / diagram_width).min(h / diagram_height))
  } else {
    0.0
  }
}

///|
pub struct GridLines {
  vertical : FixedArray[Double]
  horizontal : FixedArray[Double]
  stroke : Double
  dash : Double
  vertical_phase : Double
  horizontal_phase : Double
}

///|
fn GridAxis::lines(
  self : GridAxis,
  view : Double,
  extent : Double,
  scale : Double,
) -> FixedArray[Double] {
  let radius = extent / scale / 2.0
  let (first, origin) = self.locate(view - radius)
  let (last, _) = self.locate(view + radius)
  let lines = []
  let mut pixel = origin - view
  for index = first; index <= last; index = index + 1 {
    lines.push(pixel * scale + extent / 2.0)
    pixel += self.size(index)
  }
  FixedArray::from_array(lines)
}

///|
#export_name("ffi_runtime_grid_lines")
pub fn ffi_runtime_grid_lines(
  cols : GridAxis,
  rows : GridAxis,
  x : Double,
  y : Double,
  width : Double,
  height : Double,
  zoom : Double,
  border : Double,
) -> GridLines {
  let scale = @math.pow(2.0, zoom)
  let period = cols.minimum * scale
  let dash = period / 16.0
  fn phase(view : Double, extent : Double) -> Double {
    let remainder = extent - (extent / period).floor() * period
    view * scale + dash / 2.0 - remainder / 2.0
  }
  {
    vertical: cols.lines(x, width, scale),
    horizontal: rows.lines(y, height, scale),
    stroke: 1.0.max(border * scale),
    dash,
    vertical_phase: phase(y, height),
    horizontal_phase: phase(x, width),
  }
}
