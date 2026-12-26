// Browser APIs used by the shared Radix select are absent in jsdom.
HTMLElement.prototype.hasPointerCapture ??= () => false;
HTMLElement.prototype.setPointerCapture ??= () => {};
HTMLElement.prototype.releasePointerCapture ??= () => {};
HTMLElement.prototype.scrollIntoView ??= () => {};
// jsdom exposes scrollTo but throws a not-implemented diagnostic on use.
// Individual tests can spy on this shim to verify restoration requests.
window.scrollTo = () => {};
