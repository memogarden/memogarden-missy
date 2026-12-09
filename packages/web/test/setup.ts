// jsdom defaults are fine for the lib-level tests, plus minimal layout-API
// stubs: IntersectionObserver for any sticky/visibility sentinel (jsdom has
// no layout, so the callback simply never fires) and scrollIntoView for the
// thread's deep-link anchor (jsdom implements neither).
class IOStub {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords(): IntersectionObserverEntry[] {
    return []
  }
  root = null
  rootMargin = ''
  thresholds = []
}
// @ts-expect-error augmenting the jsdom global
globalThis.IntersectionObserver ??= IOStub

if (typeof Element !== 'undefined' && typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = function scrollIntoView(): void {}
}

export {}
