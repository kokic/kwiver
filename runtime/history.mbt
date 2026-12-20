///|
#external
type BrowserHistoryView

///|
#external
priv type HistoryState

///|
#external
priv type HistoryAction

///|
#external
priv type HistoryValue

///|
#external
priv type HistoryChange

///|
extern "js" fn BrowserHistoryView::state(
  self : BrowserHistoryView,
) -> HistoryState =
  #| view => view.state

///|
extern "js" fn BrowserHistoryView::actions(
  self : BrowserHistoryView,
) -> FixedArray[HistoryAction] =
  #| view => view.actions

///|
extern "js" fn BrowserHistoryView::key(
  self : BrowserHistoryView,
) -> FixedArray[HistoryValue] =
  #| view => view.key

///|
extern "js" fn BrowserHistoryView::effect(
  self : BrowserHistoryView,
  actions : FixedArray[HistoryAction],
  from : String,
  to : String,
) -> Bool =
  #| (view, actions, from, to) => view.effect(actions, from, to)

///|
extern "js" fn BrowserHistoryView::restore(
  self : BrowserHistoryView,
  state : HistoryState,
) -> Unit =
  #| (view, state) => view.restore(state)

///|
extern "js" fn BrowserHistoryView::refresh(
  self : BrowserHistoryView,
  panel : Bool,
) -> Unit =
  #| (view, panel) => view.refresh(panel)

///|
extern "js" fn BrowserHistoryView::autosave(self : BrowserHistoryView) -> Unit =
  #| view => view.autosave()

///|
extern "js" fn BrowserHistoryView::flush(
  self : BrowserHistoryView,
  reason : String,
) -> Unit =
  #| (view, reason) => view.flush(reason)

///|
extern "js" fn HistoryValue::same(
  self : HistoryValue,
  other : HistoryValue,
) -> Bool =
  #| (a, b) => a === b

///|
extern "js" fn HistoryValue::same_edit_value(
  self : HistoryValue,
  other : HistoryValue,
  kind : String,
) -> Bool =
  #| (a, b, kind) => {
  #|   if (a === b) return true;
  #|   if (kind === 'length') return a[0] === b[0] && a[1] === b[1];
  #|   if (kind === 'colour' || kind === 'label_colour') {
  #|     return a.h === b.h && a.s === b.s && a.l === b.l && Math.abs(a.a - b.a) <= 1e-6;
  #|   }
  #|   return false;
  #| }

///|
extern "js" fn HistoryAction::kind(self : HistoryAction) -> String =
  #| action => action.kind

///|
extern "js" fn HistoryAction::with_kind(
  self : HistoryAction,
  kind : String,
) -> HistoryAction =
  #| (action, kind) => ({ ...action, kind })

///|
extern "js" fn HistoryAction::value(self : HistoryAction) -> HistoryValue =
  #| action => action.value

///|
extern "js" fn HistoryAction::changes(
  self : HistoryAction,
) -> FixedArray[HistoryChange] =
  #| action => action[action.kind + 's']

///|
extern "js" fn HistoryChange::initial(self : HistoryChange) -> HistoryValue =
  #| change => change.from

///|
extern "js" fn HistoryChange::set_target(
  self : HistoryChange,
  value : HistoryValue,
) -> Unit =
  #| (change, value) => { change.to = value; }

///|
priv struct HistoryGroup {
  actions : FixedArray[HistoryAction]
  before : HistoryState
}

///|
/// The state at an interior cursor belongs to the following group. At the
/// tip there is no following group yet, so retain the last recorded state.
pub struct BrowserHistory {
  priv groups : Array[HistoryGroup]
  priv mut present : Int32
  priv mut tip : HistoryState?
  priv mut key : FixedArray[HistoryValue]?
}

///|
#export_name("ffi_runtime_history_new")
pub fn ffi_runtime_history_new() -> BrowserHistory {
  { groups: [], present: 0, tip: None, key: None, }
}

///|
#export_name("ffi_runtime_history_present")
pub fn ffi_runtime_history_present(history : BrowserHistory) -> Int32 {
  history.present
}

///|
#export_name("ffi_runtime_history_length")
pub fn ffi_runtime_history_length(history : BrowserHistory) -> Int32 {
  history.groups.length()
}

///|
#export_name("ffi_runtime_history_permanentise")
pub fn ffi_runtime_history_permanentise(history : BrowserHistory) -> Unit {
  history.key = None
}

///|
#export_name("ffi_runtime_history_redo")
pub fn ffi_runtime_history_redo(
  history : BrowserHistory,
  view : BrowserHistoryView,
) -> Bool {
  if history.present == history.groups.length() {
    return false
  }
  let panel = view.effect(history.groups[history.present].actions, "from", "to")
  history.present += 1
  history.key = None
  if history.present < history.groups.length() {
    view.restore(history.groups[history.present].before)
  } else if history.tip is Some(state) {
    view.restore(state)
  }
  view.refresh(panel)
  true
}

///|
#export_name("ffi_runtime_history_undo")
pub fn ffi_runtime_history_undo(
  history : BrowserHistory,
  view : BrowserHistoryView,
) -> Bool {
  if history.present == 0 {
    return false
  }
  history.present -= 1
  history.key = None
  let group = history.groups[history.present]
  let actions = group.actions
  let inverse = FixedArray::makei(actions.length(), i => {
    let action = actions[actions.length() - 1 - i]
    match action.kind() {
      "create" => action.with_kind("delete")
      "delete" => action.with_kind("create")
      _ => action
    }
  })
  let panel = view.effect(inverse, "to", "from")
  view.restore(group.before)
  view.refresh(panel)
  true
}

///|
#export_name("ffi_runtime_history_add")
pub fn ffi_runtime_history_add(
  history : BrowserHistory,
  view : BrowserHistoryView,
  invoke : Bool,
) -> Unit {
  let before = view.state()
  history.groups.truncate(history.present)
  history.groups.push({ actions: view.actions(), before, })
  // First invocation keeps the selection produced by the effect itself.
  history.tip = None
  if invoke {
    ignore(ffi_runtime_history_redo(history, view))
  } else {
    view.autosave()
    history.present += 1
  }
  history.tip = Some(before)
  history.key = None
  view.flush("add")
}

///|
fn BrowserHistory::matches(
  self : BrowserHistory,
  key : FixedArray[HistoryValue],
) -> Bool {
  guard self.key is Some(previous) else { return false }
  if previous.length() != key.length() {
    return false
  }
  for i, part in key {
    if !part.same(previous[i]) {
      return false
    }
  }
  true
}

///|
#export_name("ffi_runtime_history_modify")
pub fn ffi_runtime_history_modify(
  history : BrowserHistory,
  view : BrowserHistoryView,
) -> Unit {
  let key = view.key()
  if !history.matches(key) {
    ffi_runtime_history_add(history, view, true)
    history.key = Some(key)
    return
  }
  let group = history.groups[history.present - 1]
  let updates = view.actions()
  let mut unchanged = true
  for action in group.actions {
    for update in updates {
      if action.kind() == update.kind() {
        let target = update.value()
        for change in action.changes() {
          change.set_target(target)
          if !target.same_edit_value(change.initial(), action.kind()) {
            unchanged = false
          }
        }
        break
      }
    }
  }
  ignore(view.effect(group.actions, "from", "to"))
  if unchanged {
    history.present -= 1
    history.groups.truncate(history.present)
    history.tip = Some(group.before)
    history.key = None
    view.flush("pop")
  }
  view.autosave()
}
