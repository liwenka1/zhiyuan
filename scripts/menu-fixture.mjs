// Use native Chromium pointer/keyboard routing so a test will also catch a
// context click that focuses a row, dismisses a parent view, or hits an overlay.
import { setTimeout as delay } from "node:timers/promises";

export function itemMenus(web) {
  const js = (code) => web.executeJavaScript(code);
  const popup = '[data-slot="context-menu-content"]';
  const find = (selector) => "document.querySelector(" + JSON.stringify(selector) + ")";
  async function wait(expr, label) {
    for (let i = 0; i < 120; i++) {
      if (await js(expr)) return;
      await delay(35);
    }
    throw new Error("Menu timeout: " + label + " " + (await js(find(popup) + "?.innerText")));
  }
  async function dispatch(method, events) {
    const attached = web.debugger.isAttached();
    if (!attached) web.debugger.attach("1.3");
    try {
      for (const event of events) await web.debugger.sendCommand("Input." + method, event);
    } finally {
      if (!attached) web.debugger.detach();
    }
  }
  async function pointer(selector, button) {
    await wait(find(selector) + "?.checkVisibility()", selector);
    await js(find(selector) + '.scrollIntoView({block:"nearest"})');
    await delay(90);
    const position = await js(`(()=>{
      const el=${find(selector)};
      const r=el.getBoundingClientRect(), x=r.left+r.width*0.45, y=r.top+r.height/2;
      return el.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
    })()`);
    if (!position)
      throw new Error(
        "Covered menu target: " +
          selector +
          " " +
          (await js(`(()=>{
      const el=${find(selector)},r=el.getBoundingClientRect();
      return JSON.stringify([r,el.outerHTML.slice(0,200),document.elementFromPoint(r.left+r.width*0.45,r.top+r.height/2)?.outerHTML.slice(0,160)]);
    })()`))
      );
    await dispatch("dispatchMouseEvent", [
      { type: "mouseMoved", ...position },
      { type: "mousePressed", ...position, button, buttons: button === "right" ? 2 : 1, clickCount: 1 },
      { type: "mouseReleased", ...position, button, buttons: 0, clickCount: 1 }
    ]);
  }
  async function key(key, code, modifiers = 0) {
    await dispatch(
      "dispatchKeyEvent",
      ["keyDown", "keyUp"].map((type) => ({ type, key, code: key, windowsVirtualKeyCode: code, modifiers }))
    );
  }
  const closed = () => wait("!" + find(popup), "dismiss");
  return {
    async open(selector, keyboard = false) {
      await closed();
      if (keyboard) {
        await js(find(selector) + ".focus()");
        await key("F10", 121, 8);
      } else await pointer(selector, "right");
      await wait(find(popup + " [role=menuitem]") + "?.checkVisibility()", selector);
    },
    async choose(selector) {
      await pointer(popup + " " + selector + ":not([data-disabled])", "left");
      await closed();
    },
    async dismiss() {
      await key("Escape", 27);
      await closed();
    }
  };
}
