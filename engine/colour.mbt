///|
pub struct Colour {
  h : Int32
  s : Int32
  l : Int32
  a : Double
}

///|
pub fn Colour::new(h : Int32, s : Int32, l : Int32, a : Double) -> Colour {
  { h, s, l, a, }
}

///|
pub fn Colour::black() -> Colour {
  { h: 0, s: 0, l: 0, a: 1.0, }
}

///|
fn Colour::from_rgb(r : Int32, g : Int32, b : Int32) -> Colour {
  let r = r.to_double() / 255.0
  let g = g.to_double() / 255.0
  let b = b.to_double() / 255.0
  let max = r.max(g).max(b)
  let min = r.min(g).min(b)
  let delta = max - min
  let l = (max + min) / 2.0
  let lightness = (l * 100.0).round().to_int()
  if delta == 0.0 {
    return Colour::new(0, 0, lightness, 1.0)
  }
  let h = if max == r {
    (g - b) / delta
  } else if max == g {
    (b - r) / delta + 2.0
  } else {
    (r - g) / delta + 4.0
  }
  let hue = ((h * 60.0).round().to_int() + 360) % 360
  let s = delta / (1.0 - (2.0 * l - 1.0).abs())
  Colour::new(hue, (s * 100.0).round().to_int(), lightness, 1.0)
}

///|
pub fn Colour::is_not_black(self : Colour) -> Bool {
  self.l > 0
}

///|
pub fn Colour::same_as(self : Colour, other : Colour) -> Bool {
  let exact = self.h == other.h && self.s == other.s && self.l == other.l && self.a == other.a
  exact || (self.l == 0 && other.l == 0) || (self.l == 100 && other.l == 100)
}
