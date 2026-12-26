import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// Things a browser has and jsdom does not, which the building blocks rely on.
window.scrollTo = () => {};
Element.prototype.scrollIntoView = () => {};
Element.prototype.hasPointerCapture = () => false;
Element.prototype.releasePointerCapture = () => {};
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia = (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }) as MediaQueryList;

// No stylesheet is loaded here, so text hidden with `sr-only` would count as part of the line and run
// into the word before it: a button's name would be "EditKangemi". In a browser the class takes the
// text out of the line (it is absolutely positioned, which makes it a block), and the name is read
// "Edit Kangemi". Saying that much of the stylesheet here lets a test ask for the name a person hears.
const hidden = document.createElement("style");
hidden.textContent = ".sr-only { position: absolute; display: block; }";
document.head.append(hidden);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});
