///|
pub struct BrowserDemoCurvePointResult {
  x : Double
  y : Double
  t : Double
  angle : Double
}

///|
pub struct BrowserDemoArrowEndpointsResult {
  ok : Bool
  start : BrowserDemoCurvePointResult
  end : BrowserDemoCurvePointResult
}

///|
fn runtime_curve_point(
  x : Double,
  y : Double,
  t : Double,
  angle : Double,
) -> @engine.CurvePoint {
  @engine.CurvePoint::new(runtime_point(x, y), t, angle)
}

///|
fn runtime_arrow_shape(
  is_endpoint : Bool,
  origin_x : Double,
  origin_y : Double,
  width : Double,
  height : Double,
  radius : Double,
) -> @geometry.ArrowShape {
  let origin = runtime_point(origin_x, origin_y)
  if is_endpoint {
    @geometry.ArrowShape::endpoint(origin)
  } else {
    @geometry.ArrowShape::rounded_rect(origin, width, height, radius)
  }
}

///|
fn runtime_arrow_options(
  shape_is_arc : Bool,
  curve : Int32,
  radius : Int32,
  angle : Int32,
  offset : Int32,
) -> @engine.EdgeOptions {
  let mut options = @engine.EdgeOptions::default()
  options = if shape_is_arc {
    options.with_shape_arc()
  } else {
    options.with_shape_bezier()
  }
  options
  .with_curve(curve)
  .with_radius(radius)
  .with_angle(angle)
  .with_offset(offset)
}

///|
fn runtime_arrow_options_with_label(
  shape_is_arc : Bool,
  curve : Int32,
  radius : Int32,
  angle : Int32,
  offset : Int32,
  label_alignment : String,
  label_position : Int32,
) -> @engine.EdgeOptions {
  let options = runtime_arrow_options(
    shape_is_arc, curve, radius, angle, offset,
  ).with_label_position(label_position)
  match label_alignment {
    "centre" => options.with_label_alignment_centre()
    "center" => options.with_label_alignment_centre()
    "right" => options.with_label_alignment_right()
    "over" => options.with_label_alignment_over()
    _ => options.with_label_alignment_left()
  }
}

///|
fn runtime_arrow_local_curve_point(
  point : @engine.CurvePoint,
  render_source : @engine.Point,
  render_angle : Double,
) -> BrowserDemoCurvePointResult {
  let local_point = point.point().sub(render_source).rotate(-render_angle)
  {
    x: local_point.x,
    y: local_point.y,
    t: point.t,
    angle: point.angle - render_angle,
  }
}

///|
fn runtime_arrow_style_tokens(csv : String) -> Array[String] {
  let tokens : Array[String] = []
  if csv == "" {
    return tokens
  }
  for part in csv.split(",") {
    let token = part.to_owned()
    if token != "" {
      tokens.push(token)
    }
  }
  tokens
}

///|
#export_name("ffi_runtime_arrow_find_endpoints_local")
pub fn ffi_runtime_arrow_find_endpoints_local(
  render_source_x : Double,
  render_source_y : Double,
  render_target_x : Double,
  render_target_y : Double,
  source_is_endpoint : Bool,
  source_origin_x : Double,
  source_origin_y : Double,
  source_width : Double,
  source_height : Double,
  source_radius : Double,
  target_is_endpoint : Bool,
  target_origin_x : Double,
  target_origin_y : Double,
  target_width : Double,
  target_height : Double,
  target_radius : Double,
  shape_is_arc : Bool,
  curve : Int32,
  radius : Int32,
  angle : Int32,
  offset : Int32,
) -> BrowserDemoArrowEndpointsResult {
  let render_source = runtime_point(render_source_x, render_source_y)
  let render_target = runtime_point(render_target_x, render_target_y)
  let render_angle = render_target.sub(render_source).angle()

  let source = runtime_arrow_shape(
    source_is_endpoint, source_origin_x, source_origin_y, source_width, source_height,
    source_radius,
  )
  let target = runtime_arrow_shape(
    target_is_endpoint, target_origin_x, target_origin_y, target_width, target_height,
    target_radius,
  )
  let options = runtime_arrow_options(
    shape_is_arc, curve, radius, angle, offset,
  )
  let curve_model = @geometry.ArrowCurveModel::new(
    render_source, render_target, options,
  )
  let layout = @geometry.ArrowLayout::new(source, target, curve_model, options)
  runtime_local_endpoints(
    layout.clipped_endpoints(),
    render_source,
    render_angle,
    source_is_endpoint,
    target_is_endpoint,
  )
}

///|
fn runtime_local_endpoints(
  endpoints : @geometry.ArrowLayoutEndpoints,
  render_source : @engine.Point,
  render_angle : Double,
  source_is_endpoint : Bool,
  target_is_endpoint : Bool,
) -> BrowserDemoArrowEndpointsResult {
  let start = runtime_arrow_local_curve_point(
    endpoints.start,
    render_source,
    render_angle,
  )
  let end = runtime_arrow_local_curve_point(
    endpoints.end,
    render_source,
    render_angle,
  )

  let ok = (source_is_endpoint || endpoints.start.t > @engine.EPSILON) &&
    (target_is_endpoint || endpoints.end.t < 1.0 - @engine.EPSILON) &&
    endpoints.end.t >= endpoints.start.t

  { ok, start, end, }
}

///|
#export_name("ffi_runtime_arrow_label_position_local")
pub fn ffi_runtime_arrow_label_position_local(
  render_source_x : Double,
  render_source_y : Double,
  render_target_x : Double,
  render_target_y : Double,
  source_is_endpoint : Bool,
  source_origin_x : Double,
  source_origin_y : Double,
  source_width : Double,
  source_height : Double,
  source_radius : Double,
  target_is_endpoint : Bool,
  target_origin_x : Double,
  target_origin_y : Double,
  target_width : Double,
  target_height : Double,
  target_radius : Double,
  shape_is_arc : Bool,
  curve : Int32,
  radius : Int32,
  angle : Int32,
  offset : Int32,
  label_alignment : String,
  label_position : Int32,
  label_width : Double,
  label_height : Double,
  edge_width : Double,
) -> @engine.Point {
  let render_source = runtime_point(render_source_x, render_source_y)
  let render_target = runtime_point(render_target_x, render_target_y)

  let source = runtime_arrow_shape(
    source_is_endpoint, source_origin_x, source_origin_y, source_width, source_height,
    source_radius,
  )
  let target = runtime_arrow_shape(
    target_is_endpoint, target_origin_x, target_origin_y, target_width, target_height,
    target_radius,
  )
  let options = runtime_arrow_options_with_label(
    shape_is_arc, curve, radius, angle, offset, label_alignment, label_position,
  )
  let curve_model = @geometry.ArrowCurveModel::new(
    render_source, render_target, options,
  )
  let layout = @geometry.ArrowLayout::new(source, target, curve_model, options)
  layout.label_position_local(label_width, label_height, edge_width~)
}

///|
#export_name("ffi_runtime_arrow_render_plan_local")
pub fn ffi_runtime_arrow_render_plan_local(
  render_source_x : Double,
  render_source_y : Double,
  render_target_x : Double,
  render_target_y : Double,
  source_is_endpoint : Bool,
  source_origin_x : Double,
  source_origin_y : Double,
  source_width : Double,
  source_height : Double,
  source_radius : Double,
  target_is_endpoint : Bool,
  target_origin_x : Double,
  target_origin_y : Double,
  target_width : Double,
  target_height : Double,
  target_radius : Double,
  shape_is_arc : Bool,
  is_loop : Bool,
  geometry_curve : Int32,
  geometry_radius : Int32,
  geometry_angle : Int32,
  geometry_offset : Int32,
  display_curve : Double,
  display_loop_angle : Double,
  level : Int32,
  stroke_width : Double,
  edge_width : Double,
  head_width : Double,
  head_height : Double,
  shift_distance : Double,
  shorten_tail : Double,
  shorten_head : Double,
  body_style : String,
  dash_style : String,
  tails_csv : String,
  heads_csv : String,
) -> @geometry.ArrowRenderPlan {
  let render_source = runtime_point(render_source_x, render_source_y)
  let render_target = runtime_point(render_target_x, render_target_y)
  let render_angle = render_target.sub(render_source).angle()

  let source = runtime_arrow_shape(
    source_is_endpoint, source_origin_x, source_origin_y, source_width, source_height,
    source_radius,
  )
  let target = runtime_arrow_shape(
    target_is_endpoint, target_origin_x, target_origin_y, target_width, target_height,
    target_radius,
  )
  let options = runtime_arrow_options(
    shape_is_arc, geometry_curve, geometry_radius, geometry_angle, geometry_offset,
  )
  let curve_model = @geometry.ArrowCurveModel::new(
    render_source, render_target, options,
  )
  let layout = @geometry.ArrowLayout::new(source, target, curve_model, options)
  let clipped = runtime_local_endpoints(
    layout.clipped_endpoints(),
    render_source,
    render_angle,
    source_is_endpoint,
    target_is_endpoint,
  )
  runtime_arrow_plan(
    clipped,
    shape_is_arc,
    is_loop,
    render_target.sub(render_source).length(),
    render_angle,
    display_curve,
    display_loop_angle,
    level,
    stroke_width,
    edge_width,
    head_width,
    head_height,
    shift_distance,
    shorten_tail,
    shorten_head,
    body_style,
    dash_style,
    tails_csv,
    heads_csv,
  )
}

///|
fn runtime_arrow_plan(
  clipped : BrowserDemoArrowEndpointsResult,
  shape_is_arc : Bool,
  is_loop : Bool,
  length : Double,
  render_angle : Double,
  display_curve : Double,
  display_loop_angle : Double,
  level : Int32,
  stroke_width : Double,
  edge_width : Double,
  head_width : Double,
  head_height : Double,
  shift_distance : Double,
  shorten_tail : Double,
  shorten_head : Double,
  body_style : String,
  dash_style : String,
  tails_csv : String,
  heads_csv : String,
) -> @geometry.ArrowRenderPlan {
  if !clipped.ok {
    return @geometry.arrow_render_plan_invalid()
  }
  let local_start = clipped.start
  let local_end = clipped.end
  @geometry.arrow_render_plan_local(
    shape_is_arc,
    is_loop,
    length,
    display_curve,
    display_loop_angle,
    runtime_curve_point(
      local_start.x,
      local_start.y,
      local_start.t,
      local_start.angle,
    ),
    runtime_curve_point(local_end.x, local_end.y, local_end.t, local_end.angle),
    level,
    stroke_width,
    edge_width,
    head_width,
    head_height,
    shift_distance,
    shorten_tail,
    shorten_head,
    body_style,
    dash_style,
    render_angle,
    runtime_arrow_style_tokens(tails_csv),
    runtime_arrow_style_tokens(heads_csv),
  )
}

///|
#export_name("ffi_runtime_arrow_frame")
pub fn ffi_runtime_arrow_frame(
  source_x : Double,
  source_y : Double,
  target_x : Double,
  target_y : Double,
  is_arc : Bool,
  is_loop : Bool,
  curve : Double,
  angle : Double,
) -> @geometry.ArrowFrame {
  @geometry.ArrowFrame::new(
    runtime_point(source_x, source_y),
    runtime_point(target_x, target_y),
    is_arc,
    is_loop,
    curve,
    angle,
  )
}

///|
#export_name("ffi_runtime_arrow_scene")
pub fn ffi_runtime_arrow_scene(
  source_is_endpoint : Bool,
  source_origin_x : Double,
  source_origin_y : Double,
  source_width : Double,
  source_height : Double,
  source_radius : Double,
  target_is_endpoint : Bool,
  target_origin_x : Double,
  target_origin_y : Double,
  target_width : Double,
  target_height : Double,
  target_radius : Double,
  shape_is_arc : Bool,
  is_loop : Bool,
  geometry_curve : Int32,
  geometry_radius : Int32,
  geometry_angle : Int32,
  geometry_offset : Int32,
  display_is_arc : Bool,
  display_curve : Double,
  display_loop_angle : Double,
  level : Int32,
  shift_distance : Double,
  shorten_tail : Double,
  shorten_head : Double,
  body_style : String,
  dash_style : String,
  tails_csv : String,
  heads_csv : String,
  has_label : Bool,
  label_alignment : String,
  label_position : Int32,
  label_width : Double,
  label_height : Double,
) -> @geometry.ArrowScene {
  let source = runtime_arrow_shape(
    source_is_endpoint, source_origin_x, source_origin_y, source_width, source_height,
    source_radius,
  )
  let target = runtime_arrow_shape(
    target_is_endpoint, target_origin_x, target_origin_y, target_width, target_height,
    target_radius,
  )
  let frame = @geometry.ArrowFrame::new(
    source.origin(),
    target.origin(),
    display_is_arc,
    is_loop,
    display_curve,
    display_loop_angle,
  )
  let options = runtime_arrow_options_with_label(
    shape_is_arc, geometry_curve, geometry_radius, geometry_angle, geometry_offset,
    label_alignment, label_position,
  )
  let model = @geometry.ArrowCurveModel::new(
    frame.source,
    frame.target,
    options,
  )
  let layout = @geometry.ArrowLayout::new(source, target, model, options)
  let endpoints = layout.clipped_endpoints()
  let clipped = runtime_local_endpoints(
    endpoints,
    frame.source,
    frame.angle,
    source_is_endpoint,
    target_is_endpoint,
  )
  let dims = @geometry.ArrowDimensions::new(level, body_style)
  let plan = runtime_arrow_plan(
    clipped,
    shape_is_arc,
    is_loop,
    frame.length,
    frame.angle,
    display_curve,
    display_loop_angle,
    level,
    dims.stroke_width,
    dims.edge_width,
    dims.head_width,
    dims.head_height,
    shift_distance,
    shorten_tail,
    shorten_head,
    body_style,
    dash_style,
    tails_csv,
    heads_csv,
  )
  let label = if has_label && plan.edge_valid {
    layout.label_for_endpoints(
      endpoints,
      label_width,
      label_height,
      dims.edge_width,
    )
  } else {
    @engine.Point::zero()
  }
  @geometry.ArrowScene::new(
    plan,
    dims,
    frame.source,
    label,
    label_width,
    label_height,
  )
}
