/** `getElementById` that fails loudly instead of returning null. */
export function el(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing required element: #${id}`);
  return node;
}

export function canvasEl(id: string): HTMLCanvasElement {
  const node = el(id);
  if (!(node instanceof HTMLCanvasElement)) throw new Error(`#${id} is not a <canvas>`);
  return node;
}

export function inputEl(id: string): HTMLInputElement {
  const node = el(id);
  if (!(node instanceof HTMLInputElement)) throw new Error(`#${id} is not an <input>`);
  return node;
}

export function selectEl(id: string): HTMLSelectElement {
  const node = el(id);
  if (!(node instanceof HTMLSelectElement)) throw new Error(`#${id} is not a <select>`);
  return node;
}

/** Toggle an element's visibility via the Tailwind `hidden` utility. */
export function setVisible(node: HTMLElement, visible: boolean): void {
  node.classList.toggle('hidden', !visible);
}
