// Keeps Tab / Shift+Tab inside a modal <dialog>, wrapping at both ends.
export function containDialogTab(event) {
  if (event.key !== 'Tab') return;
  const dialog = event.currentTarget;
  const controls = Array.from(dialog.querySelectorAll('button, a[href], input, select, textarea, [tabindex]'))
    .filter((node) => !node.disabled && node.tabIndex >= 0 && node.getClientRects().length);
  const first = controls[0];
  const last = controls[controls.length - 1];
  const active = dialog.ownerDocument.activeElement;
  if (controls.length && ((!event.shiftKey && active === last) || (event.shiftKey && active === first))) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}
