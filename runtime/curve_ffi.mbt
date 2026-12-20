///|
pub struct CurveParameterResult {
  t : Double
  error : String
}

///|
#export_name("ffi_runtime_curve_parameter")
pub fn ffi_runtime_curve_parameter(
  is_arc : Bool,
  x : Double,
  y : Double,
  chord : Double,
  major : Bool,
  curve : Double,
  angle : Double,
  length : Double,
  clamp : Bool,
) -> CurveParameterResult {
  if length < 0.0 {
    return {
      t: 0.0,
      error: if clamp {
        ""
      } else {
        "Length was less than 0."
      },
    }
  }
  if !is_arc && length == 0.0 {
    return { t: 0.0, error: "", }
  }
  let (t, overflow) = if is_arc {
    let arc = runtime_arc(x, y, chord, major, curve, angle)
    (
      arc.t_after_length(clamp=true)(length),
      !clamp && length > arc.arc_length(1.0),
    )
  } else {
    let bezier = runtime_bezier(x, y, chord, curve, angle)
    let t = bezier.t_after_length(clamp=true)(length)
    // Only the clamped end is ambiguous; don't delineate the curve twice otherwise.
    (t, !clamp && t == 1.0 && length > bezier.arc_length(1.0))
  }
  let error = if overflow {
    "Length was greater than the arc length."
  } else {
    ""
  }
  { t, error, }
}

///|
#export_name("ffi_runtime_arc_profile")
pub fn ffi_runtime_arc_profile(
  chord : Double,
  major : Bool,
  radius : Double,
) -> @geometry.ArrowArcProfile {
  @geometry.ArrowArcProfile::new(
    runtime_arc(0.0, 0.0, chord, major, radius, 0.0),
  )
}

///|
#export_name("ffi_runtime_arc_for_chord")
pub fn ffi_runtime_arc_for_chord(
  chord : Double,
  radius : Double,
) -> @geometry.ArrowArcProfile {
  @geometry.ArrowArcProfile::new(
    @geometry.arrow_render_arc_for_chord(chord, radius),
  )
}

///|
#export_name("ffi_runtime_bezier_control")
pub fn ffi_runtime_bezier_control(
  width : Double,
  height : Double,
) -> @engine.Point {
  @geometry.arrow_bezier_control(width, height)
}

///|
#export_name("ffi_runtime_cubic_bezier_point")
pub fn ffi_runtime_cubic_bezier_point(
  x0 : Double,
  y0 : Double,
  x1 : Double,
  y1 : Double,
  x2 : Double,
  y2 : Double,
  x3 : Double,
  y3 : Double,
  t : Double,
) -> @engine.Point {
  let u = 1.0 - t
  runtime_point(x0, y0)
  .mul(u * u * u)
  .add(runtime_point(x1, y1).mul(3.0 * (u * u) * t))
  .add(runtime_point(x2, y2).mul(3.0 * u * (t * t)))
  .add(runtime_point(x3, y3).mul(t * t * t))
}

///|
fn runtime_point(x : Double, y : Double) -> @engine.Point {
  @engine.Point::new(x, y)
}

///|
fn runtime_bezier(
  origin_x : Double,
  origin_y : Double,
  w : Double,
  h : Double,
  angle : Double,
) -> @engine.Bezier {
  @engine.Bezier::new(runtime_point(origin_x, origin_y), w, h, angle)
}

///|
fn runtime_arc(
  origin_x : Double,
  origin_y : Double,
  chord : Double,
  major : Bool,
  radius : Double,
  angle : Double,
) -> @engine.Arc {
  @engine.Arc::new(
    runtime_point(origin_x, origin_y),
    chord,
    major,
    radius,
    angle,
  )
}

///|
#export_name("ffi_runtime_bezier_point")
pub fn ffi_runtime_bezier_point(
  origin_x : Double,
  origin_y : Double,
  w : Double,
  h : Double,
  angle : Double,
  t : Double,
) -> @engine.Point {
  runtime_bezier(origin_x, origin_y, w, h, angle).point(t)
}

///|
#export_name("ffi_runtime_bezier_tangent")
pub fn ffi_runtime_bezier_tangent(
  origin_x : Double,
  origin_y : Double,
  w : Double,
  h : Double,
  angle : Double,
  t : Double,
) -> Double {
  runtime_bezier(origin_x, origin_y, w, h, angle).tangent(t)
}

///|
#export_name("ffi_runtime_bezier_arc_length")
pub fn ffi_runtime_bezier_arc_length(
  origin_x : Double,
  origin_y : Double,
  w : Double,
  h : Double,
  angle : Double,
  t : Double,
) -> Double {
  runtime_bezier(origin_x, origin_y, w, h, angle).arc_length(t)
}

///|
#export_name("ffi_runtime_bezier_t_after_length")
pub fn ffi_runtime_bezier_t_after_length(
  origin_x : Double,
  origin_y : Double,
  w : Double,
  h : Double,
  angle : Double,
  length : Double,
) -> Double {
  runtime_bezier(origin_x, origin_y, w, h, angle).t_after_length()(length)
}

///|
#export_name("ffi_runtime_bezier_height")
pub fn ffi_runtime_bezier_height(
  origin_x : Double,
  origin_y : Double,
  w : Double,
  h : Double,
  angle : Double,
) -> Double {
  runtime_bezier(origin_x, origin_y, w, h, angle).height()
}

///|
#export_name("ffi_runtime_bezier_width")
pub fn ffi_runtime_bezier_width(
  origin_x : Double,
  origin_y : Double,
  w : Double,
  h : Double,
  angle : Double,
) -> Double {
  runtime_bezier(origin_x, origin_y, w, h, angle).width()
}

///|
fn runtime_rounded_rectangle(
  centre_x : Double,
  centre_y : Double,
  width : Double,
  height : Double,
  radius : Double,
) -> @engine.RoundedRectangle {
  @engine.RoundedRectangle::new(
    runtime_point(centre_x, centre_y),
    width,
    height,
    radius,
  )
}

///|
pub fn ffi_runtime_bezier_intersections_with_rounded_rectangle(
  origin_x : Double,
  origin_y : Double,
  w : Double,
  h : Double,
  angle : Double,
  centre_x : Double,
  centre_y : Double,
  width : Double,
  height : Double,
  radius : Double,
  permit_containment : Bool,
) -> Array[@engine.CurvePoint] {
  runtime_bezier(origin_x, origin_y, w, h, angle).intersections_with_rounded_rectangle(
    runtime_rounded_rectangle(centre_x, centre_y, width, height, radius),
    permit_containment,
  )
}

///|
#export_name("ffi_runtime_bezier_intersections_with_rounded_rectangle")
pub fn ffi_runtime_bezier_intersections_with_rounded_rectangle_js(
  origin_x : Double,
  origin_y : Double,
  w : Double,
  h : Double,
  angle : Double,
  centre_x : Double,
  centre_y : Double,
  width : Double,
  height : Double,
  radius : Double,
  permit_containment : Bool,
) -> FixedArray[@engine.CurvePoint] {
  FixedArray::from_array(
    ffi_runtime_bezier_intersections_with_rounded_rectangle(
      origin_x, origin_y, w, h, angle, centre_x, centre_y, width, height, radius,
      permit_containment,
    ),
  )
}

///|
#export_name("ffi_runtime_arc_point")
pub fn ffi_runtime_arc_point(
  origin_x : Double,
  origin_y : Double,
  chord : Double,
  major : Bool,
  radius : Double,
  angle : Double,
  t : Double,
) -> @engine.Point {
  runtime_arc(origin_x, origin_y, chord, major, radius, angle).point(t)
}

///|
#export_name("ffi_runtime_arc_tangent")
pub fn ffi_runtime_arc_tangent(
  origin_x : Double,
  origin_y : Double,
  chord : Double,
  major : Bool,
  radius : Double,
  angle : Double,
  t : Double,
) -> Double {
  runtime_arc(origin_x, origin_y, chord, major, radius, angle).tangent(t)
}

///|
#export_name("ffi_runtime_arc_arc_length")
pub fn ffi_runtime_arc_arc_length(
  origin_x : Double,
  origin_y : Double,
  chord : Double,
  major : Bool,
  radius : Double,
  angle : Double,
  t : Double,
) -> Double {
  runtime_arc(origin_x, origin_y, chord, major, radius, angle).arc_length(t)
}

///|
#export_name("ffi_runtime_arc_t_after_length")
pub fn ffi_runtime_arc_t_after_length(
  origin_x : Double,
  origin_y : Double,
  chord : Double,
  major : Bool,
  radius : Double,
  angle : Double,
  length : Double,
) -> Double {
  runtime_arc(origin_x, origin_y, chord, major, radius, angle).t_after_length()(
    length,
  )
}

///|
#export_name("ffi_runtime_arc_height")
pub fn ffi_runtime_arc_height(
  origin_x : Double,
  origin_y : Double,
  chord : Double,
  major : Bool,
  radius : Double,
  angle : Double,
) -> Double {
  runtime_arc(origin_x, origin_y, chord, major, radius, angle).height()
}

///|
#export_name("ffi_runtime_arc_width")
pub fn ffi_runtime_arc_width(
  origin_x : Double,
  origin_y : Double,
  chord : Double,
  major : Bool,
  radius : Double,
  angle : Double,
) -> Double {
  runtime_arc(origin_x, origin_y, chord, major, radius, angle).width()
}

///|
pub fn ffi_runtime_arc_intersections_with_rounded_rectangle(
  origin_x : Double,
  origin_y : Double,
  chord : Double,
  major : Bool,
  radius : Double,
  angle : Double,
  centre_x : Double,
  centre_y : Double,
  width : Double,
  height : Double,
  rect_radius : Double,
  permit_containment : Bool,
) -> Array[@engine.CurvePoint] {
  runtime_arc(origin_x, origin_y, chord, major, radius, angle).intersections_with_rounded_rectangle(
    runtime_rounded_rectangle(centre_x, centre_y, width, height, rect_radius),
    permit_containment,
  )
}

///|
#export_name("ffi_runtime_arc_intersections_with_rounded_rectangle")
pub fn ffi_runtime_arc_intersections_with_rounded_rectangle_js(
  origin_x : Double,
  origin_y : Double,
  chord : Double,
  major : Bool,
  radius : Double,
  angle : Double,
  centre_x : Double,
  centre_y : Double,
  width : Double,
  height : Double,
  rect_radius : Double,
  permit_containment : Bool,
) -> FixedArray[@engine.CurvePoint] {
  FixedArray::from_array(
    ffi_runtime_arc_intersections_with_rounded_rectangle(
      origin_x, origin_y, chord, major, radius, angle, centre_x, centre_y, width,
      height, rect_radius, permit_containment,
    ),
  )
}

///|
#export_name("ffi_runtime_arc_angle_in_arc")
pub fn ffi_runtime_arc_angle_in_arc(
  origin_x : Double,
  origin_y : Double,
  chord : Double,
  major : Bool,
  radius : Double,
  angle : Double,
  target_angle : Double,
) -> Bool {
  runtime_arc(origin_x, origin_y, chord, major, radius, angle).angle_in_arc(
    target_angle,
  )
}
