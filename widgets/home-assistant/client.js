import { renderControls } from '/js/controls.js';
export function render(el, ctx) {
  renderControls(el, ctx, { emptyText: 'Edit this widget, click “Test connection”, then click entities to add them.' });
}
