///|
pub fn arrow_bezier_control(width : Double, height : Double) -> Point {
  Point::new(width / 2.0, height)
}

///|
fn arrow_arc_straight(arc : Arc) -> Bool {
  !arc.major && Double::abs(arc.sagitta) <= 1.0
}

///|
pub struct ArrowArcProfile {
  major : Bool
  radius : Double
  sagitta : Double
  straight : Bool
  svg_radius : Double
  clockwise : Bool
}

///|
pub fn ArrowArcProfile::new(arc : Arc) -> ArrowArcProfile {
  // SVG scales undersized radii. The JS-facing sagitta stays undefined (NaN)
  // in that case, even though the intersection model clamps the radicand.
  let inside = arc.radius * arc.radius - arc.chord * arc.chord / 4.0
  {
    major: arc.major,
    radius: arc.radius,
    sagitta: if inside < 0.0 {
      @math.pow(inside, 0.5)
    } else {
      arc.sagitta
    },
    straight: inside >= 0.0 && arrow_arc_straight(arc),
    svg_radius: Double::abs(arc.radius),
    clockwise: arc.radius >= 0.0,
  }
}

///|
pub struct ArrowFrame {
  source : Point
  target : Point
  vector : Point
  length : Double
  angle : Double
  arc : ArrowArcProfile?
}

///|
pub fn ArrowFrame::new(
  source : Point,
  target : Point,
  is_arc : Bool,
  is_loop : Bool,
  curve : Double,
  loop_angle : Double,
) -> ArrowFrame {
  // Only the render chord is nudged. Clipping still uses the original shapes.
  let delta = target.sub(source)
  let (source, target) = if is_arc && delta.is_zero() {
    let nudge = Point::lendir(
      ArrowCurveModelConfig::default().minimum_arc_chord / 2.0,
      delta.angle() + loop_angle,
    )
    (source.sub(nudge), target.add(nudge))
  } else {
    (source, target)
  }
  let vector = target.sub(source)
  let length = vector.length()
  let arc = if !is_arc {
    None
  } else if is_loop {
    Some(
      ArrowArcProfile::new(
        Arc::new(Point::zero(), length, true, curve, loop_angle),
      ),
    )
  } else {
    Some(ArrowArcProfile::new(arrow_render_arc_for_chord(length, curve)))
  }
  { source, target, vector, length, angle: vector.angle(), arc, }
}

///|
pub struct ArrowMaskStroke {
  cut : Bool
  width : Double
}

///|
pub struct ArrowDimensions {
  stroke_width : Double
  edge_width : Double
  head_width : Double
  head_height : Double
  background_width : Double
  background_radius : Double
  handle_size : Double
  masks : FixedArray[ArrowMaskStroke]
}

///|
pub fn ArrowDimensions::new(
  level : Int32,
  body_style : String,
) -> ArrowDimensions {
  let n = level.to_double()
  let spacing = (n - 1.0) * ARROW_RENDER_LINE_SPACING
  let stroke_width = n * ARROW_RENDER_STROKE_WIDTH + spacing
  let edge_width = if body_style == "squiggly" {
    n * ARROW_RENDER_SQUIGGLY_TRIANGLE_HEIGHT * 2.0 +
    ARROW_RENDER_STROKE_WIDTH +
    spacing
  } else {
    stroke_width
  }
  let pitch = ARROW_RENDER_LINE_SPACING + ARROW_RENDER_STROKE_WIDTH
  let background_width = edge_width + ARROW_RENDER_BACKGROUND_PADDING * 2.0
  let masks = []
  for i = level - 1, cut = true; i > 0; i = i - 1, cut = !cut {
    let width = (i - 1).to_double() * pitch +
      (if cut { ARROW_RENDER_LINE_SPACING } else { ARROW_RENDER_STROKE_WIDTH })
    masks.push({ cut, width, })
  }
  {
    stroke_width,
    edge_width,
    head_width: pitch + (n - 1.0) * 2.0,
    head_height: edge_width + pitch * 2.0,
    background_width,
    background_radius: background_width / 2.0,
    handle_size: ARROW_RENDER_HANDLE_RADIUS * 2.0,
    masks: FixedArray::from_array(masks),
  }
}

///|
pub struct ArrowHandlePlan {
  centre : Point
  pivot : Point
}

///|
fn arrow_handle_plan(offset : Point, endpoint : CurvePoint) -> ArrowHandlePlan {
  let point = endpoint.point()
  {
    centre: offset.add(point),
    pivot: Point::new(ARROW_RENDER_HANDLE_RADIUS, ARROW_RENDER_HANDLE_RADIUS).sub(
      point,
    ),
  }
}

///|
pub struct ArrowScene {
  plan : ArrowRenderPlan
  dimensions : ArrowDimensions
  source : Point
  translation : Point
  start_handle : ArrowHandlePlan
  end_handle : ArrowHandlePlan
  label_origin : Point
  label_pivot : Point
  label_rotation : Double
}

///|
pub fn ArrowScene::new(
  plan : ArrowRenderPlan,
  dimensions : ArrowDimensions,
  source : Point,
  label : Point,
  label_width : Double,
  label_height : Double,
) -> ArrowScene {
  let label_pivot = Point::new(label_width, label_height).div(2.0)
  {
    plan,
    dimensions,
    source,
    translation: source.sub(plan.offset),
    start_handle: arrow_handle_plan(plan.offset, plan.start),
    end_handle: arrow_handle_plan(plan.offset, plan.end),
    label_origin: label.add(plan.offset).sub(label_pivot),
    label_pivot,
    label_rotation: -arrow_render_rad_to_deg(plan.angle),
  }
}
