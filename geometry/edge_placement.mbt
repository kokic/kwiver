///|
pub struct EdgeStyleMetrics {
  label_position : Double
  shift : Double
  curve : Double
  angle : Double
  tail : Double
  head : Double
}

///|
pub fn ArrowCurveModel::style_metrics(
  self : ArrowCurveModel,
  start : Double,
  end : Double,
) -> EdgeStyleMetrics {
  let options = self.options
  let visible = self.arc_length(end) - self.arc_length(start)
  {
    label_position: options.label_position.to_double() / 100.0,
    shift: options.offset.to_double() * self.config.edge_offset_distance,
    curve: if self.local_is_arc() {
      self.loop_radius_pixels()
    } else {
      self.bezier_height_pixels()
    },
    angle: arrow_curve_model_deg_to_rad(options.angle.to_double()),
    tail: visible * options.shorten.source.to_double() / 100.0,
    head: visible * options.shorten.target.to_double() / 100.0,
  }
}

///|
pub struct EdgeAnchors {
  centre : Point
  phantom : Point
}

///|
pub fn ArrowFrame::anchors(
  self : ArrowFrame,
  origin : Point,
  height : Double,
  shift : Double,
  start : Double,
  end : Double,
) -> EdgeAnchors {
  let curve = match self.arc {
    Some(arc) =>
      ArrowCurveModelData::Arc(
        Arc::new(Point::zero(), self.length, arc.major, arc.radius, 0.0),
      )
    None =>
      ArrowCurveModelData::Bezier(
        Bezier::new(Point::zero(), self.length, height, 0.0),
      )
  }
  fn anchor(t : Double) -> Point {
    let shifted = ArrowCurveModel::curve_point(curve, t).add(
      Point::new(0.0, shift),
    )
    origin.add(shifted.rotate(self.angle))
  }
  { centre: anchor((start + end) / 2.0), phantom: anchor(0.5), }
}
