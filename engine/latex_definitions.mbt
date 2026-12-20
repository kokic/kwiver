///|
pub struct LatexDefinitions {
  macros : Map[String, String?]
  colours : Map[String, Colour]
  warnings : Array[String]
}

///|
fn latex_colour(model : StringView, value : StringView) -> Colour? {
  if model == "HTML" {
    guard value =~ re"^[a-fA-F0-9]{6}$" else { return None }
    let rgb = @string.parse_int(value, radix=16) catch { _ => return None }
    return Some(Colour::from_rgb(rgb >> 16, (rgb >> 8) & 255, rgb & 255))
  }
  let channels : Array[Int32] = []
  for component in value.split(",") {
    guard component =~ re"^[0-9]+(\.[0-9]+)?$" else { return None }
    let x = @string.parse_double(component) catch { _ => return None }
    match model {
      "gray" if x <= 1.0 => channels.push((x * 100.0).round().to_int())
      "rgb" if x <= 1.0 => channels.push((x * 255.0).round().to_int())
      "RGB" if x <= 255.0 && x == x.floor() => channels.push(x.to_int())
      _ => return None
    }
  }
  match (model, channels) {
    ("gray", [l]) => Some(Colour::new(0, 0, l, 1.0))
    ("rgb" | "RGB", [r, g, b]) => Some(Colour::from_rgb(r, g, b))
    _ => None
  }
}

///|
fn latex_macro_body(group : StringView, arity : Int32) -> String? {
  guard latex_take_braced_group(group.to_owned()) is Some((body, "")) else {
    return None
  }
  let chars = body.iter()
  while chars.next() is Some(c) {
    match c {
      '\\' => ignore(chars.next())
      '#' =>
        match chars.next() {
          Some('#') => ()
          Some('1'..<='9' as digit) if digit.to_int() - '0'.to_int() <= arity =>
            ()
          _ => return None
        }
      _ => ()
    }
  }
  Some(body)
}

///|
pub fn parse_latex_definitions(text : String) -> LatexDefinitions {
  // Disable KaTeX's built-in set notation unless the user defines it.
  let macros : Map[String, String?] = { "\\set": None, "\\Set": None }
  let colours : Map[String, Colour] = Map([])
  let warnings = []
  // Match JS trim() and /\s/, including the BOM of a pasted definition file.
  let whitespace = "\t\n\u000b\u000c\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
  for raw in text.split("\n") {
    let line = raw.trim(chars=whitespace)
    if line.is_empty() || line.has_prefix("%") {
      continue
    }
    if line =~ (
        re"^\\" +
        (re"(re)?newcommand|DeclareMathOperator" as kind) +
        (re"\*?" as star) +
        (re"[{]\\[a-zA-Z]+[}]|\\[a-zA-Z]+" as name) +
        (re"(\[[0-9]\])?" as arity) +
        (re"[{].*$" as group)
      ) {
      let operator = kind == "DeclareMathOperator"
      if operator && !arity.is_empty() {
        warnings.push(
          "Operators defined with `\\DeclareMathOperator` may take no arguments.",
        )
        continue
      }
      let count = if arity.is_empty() {
        0
      } else {
        arity[1].to_int() - '0'.to_int()
      }
      guard latex_macro_body(group, count) is Some(body) else {
        warnings.push("Ignoring invalid macro definition: `\{line}`")
        continue
      }
      let command = name.trim(chars="{}").to_owned()
      macros[command] = Some(
        if operator {
          "\\operatorname\{star}{\{body}}"
        } else {
          body
        },
      )
      continue
    }
    let compact = String::from_iter(
      line.iter().filter(c => !whitespace.contains_char(c)),
    )
    if compact =~ (
        re"^\\definecolor[{]" +
        (re"[a-zA-Z0-9\-]+" as name) +
        re"[}][{]" +
        (re"rgb|RGB|gray|HTML" as model) +
        re"[}][{]" +
        (re"[^{}]*" as value) +
        re"[}]$"
      ) {
      match latex_colour(model, value) {
        Some(colour) => colours[name.to_owned()] = colour
        None =>
          warnings.push("Ignoring invalid colour specification for `\{name}`")
      }
    } else {
      warnings.push("Ignoring unrecognised definition: `\{line}`")
    }
  }
  { macros, colours, warnings, }
}
