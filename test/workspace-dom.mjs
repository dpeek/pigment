export class ElementStub extends EventTarget {
  constructor(tagName = "section") {
    super();
    this.tagName = tagName;
    this.style = {
      setProperty(name, value) {
        this[name] = value;
      },
    };
    this.dataset = {};
    this.children = [];
    this.attributes = new Map();
    this.captures = new Set();
    this.clientWidth = 1000;
    this.clientHeight = 800;
  }
  append(...children) {
    for (const child of children) {
      child.parent = this;
      this.children.push(child);
    }
  }
  remove() {
    if (this.parent)
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
  }
  setAttribute(name, value) {
    this.attributes.set(name, value);
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  classList = {
    add: (name) => {
      this.className = [this.className, name].filter(Boolean).join(" ");
    },
  };
  querySelector(selector) {
    return (
      descendants(this).find((child) => "#" + child.id === selector) ?? null
    );
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  matches() {
    return false;
  }
  contains(element) {
    return (
      element === this || this.children.some((child) => child.contains(element))
    );
  }
  closest(selector) {
    const matches = selector.split(",").some((part) => {
      if (part === "button") return this.tagName === "button";
      if (part === '[role="toolbar"]')
        return this.attributes.get("role") === "toolbar";
      if (part === "button:not([data-path-point])")
        return this.tagName === "button" && !this.dataset.pathPoint;
      if (part === "[contenteditable=true]")
        return this.attributes.get("contenteditable") === "true";
      if (part.startsWith("#")) return this.id === part.slice(1);
      return this.tagName === part;
    });
    return matches ? this : (this.parent?.closest(selector) ?? null);
  }
  focus() {
    globalThis.document.activeElement = this;
    this.dispatchEvent(new Event("focus"));
  }
  blur() {
    if (globalThis.document.activeElement === this) {
      globalThis.document.activeElement = undefined;
      this.dispatchEvent(new Event("blur"));
    }
  }
  select() {
    this.selectionStart = 0;
    this.selectionEnd = this.value?.length ?? 0;
  }
  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      width: this.clientWidth,
      height: this.clientHeight,
    };
  }
  setPointerCapture(id) {
    this.captures.add(id);
  }
  hasPointerCapture(id) {
    return this.captures.has(id);
  }
  releasePointerCapture(id) {
    this.captures.delete(id);
    this.dispatchEvent(
      Object.assign(new Event("lostpointercapture"), { pointerId: id }),
    );
  }
}

export function descendants(element) {
  return element.children.flatMap((child) => [child, ...descendants(child)]);
}

export function installWorkspaceDom() {
  const globals = {
    Element: ElementStub,
    HTMLElement: ElementStub,
    window: new EventTarget(),
    WheelEvent: { DOM_DELTA_PIXEL: 0, DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 },
    OffscreenCanvas: class {
      getContext() {
        return {
          measureText(text) {
            const size = Number(/([\d.]+)px/.exec(this.font)?.[1]) || 14;
            return {
              width: (text.length * size) / 2,
              actualBoundingBoxAscent: size * 0.7,
            };
          },
        };
      }
    },
    document: Object.assign(new EventTarget(), {
      body: new ElementStub("body"),
      createElement: (tag) => new ElementStub(tag),
    }),
  };
  const old = Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  Object.assign(globalThis, globals);
  return () => {
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  };
}
