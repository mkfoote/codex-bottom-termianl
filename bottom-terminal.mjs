import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const terminalTab = '[role="tabpanel"][data-app-shell-tab-panel-controller="right"][data-tab-id^="terminal:"]:not([inert]):not([aria-hidden="true"])';
const paneSelector = 'aside[data-app-shell-focus-area="right-panel"]:not([inert]):not([aria-hidden="true"])';
const workspace = '[data-app-shell-main-surface="default"] > div';
const activationSelector = `${workspace} > ${paneSelector} ${terminalTab}`;
const layoutAttribute = 'data-local-codex-terminal-layout';
const dockAttribute = 'data-local-codex-terminal-dock';
const layout = `[${layoutAttribute}]`;
const dock = `[${dockAttribute}]`;
const clipContainer = 'div.absolute.inset-0.overflow-hidden';
const resizeOptions = {
  dock,
  dockAttribute,
  layoutAttribute,
  activationSelector,
  paneSelector,
  handleAttribute: 'data-local-codex-terminal-resizer',
  readyAnimation: 'local-codex-terminal-dock-ready',
  heightProperty: '--local-codex-terminal-height',
  storageKey: 'local-codex-terminal-height-v1',
  minTerminal: 120,
  minChat: 160,
};
const handle = `[${resizeOptions.handleAttribute}]`;

const stylesheet = `
${layout} {
  flex-direction: column !important;
}
${layout} > [data-app-shell-main-content-layout] {
  width: 100% !important;
  min-height: 0 !important;
}
${dock} {
  order: 1;
  width: 100% !important;
  height: clamp(
    min(${resizeOptions.minTerminal}px, 50%),
    var(${resizeOptions.heightProperty}, min(32%, 360px)),
    max(50%, calc(100% - ${resizeOptions.minChat}px))
  ) !important;
  margin-inline: 0 !important;
  border-block-start: 1px solid var(--color-border-default, currentColor);
  background: var(--color-codex-terminal-background, var(--color-surface));
}
${dock} > div:not(${handle}) > ${clipContainer} {
  clip-path: none !important;
  contain: layout paint;
}
${dock} > div:not(${handle}) > ${clipContainer} > div {
  width: 100% !important;
  border-inline-width: 0 !important;
}
${dock} > div:not(${handle}) > :not(${clipContainer}) {
  display: none !important;
}
${activationSelector}::after {
  content: "";
  position: absolute;
  width: 0;
  height: 0;
  pointer-events: none;
  animation: ${resizeOptions.readyAnimation} 1ms;
}
@keyframes ${resizeOptions.readyAnimation} {
  from { opacity: 0; }
  to { opacity: 1; }
}
${handle} {
  display: none;
}
${dock} > ${handle} {
  position: absolute;
  z-index: 60;
  inset-inline: 0;
  top: -7px;
  height: 13px;
  display: grid;
  place-items: center;
  cursor: ns-resize;
  pointer-events: auto;
  touch-action: none;
  user-select: none;
  -webkit-app-region: no-drag;
}
${handle}::before {
  content: "";
  width: 32px;
  height: 3px;
  border-radius: 3px;
  background: currentColor;
  opacity: 0.3;
}
${handle}:hover::before, ${handle}:focus-visible::before {
  opacity: 0.8;
}
${handle}:focus-visible {
  outline: 2px solid var(--color-text-info, Highlight);
  outline-offset: -2px;
}
${handle} > span {
  display: none;
  position: absolute;
  inset-inline: 0;
  top: 6px;
  height: 2px;
  background: var(--color-text-info, Highlight);
  pointer-events: none;
}
${handle}[data-resizing] > span {
  display: block;
  will-change: transform;
}
`;

function installResizeControls(options) {
  if (window !== window.top || location.protocol !== 'app:' || location.host !== '-') return;
  const { dock, dockAttribute, layoutAttribute, activationSelector, paneSelector, handleAttribute,
    readyAnimation, heightProperty, storageKey, minTerminal, minChat } = options;
  const root = document.documentElement;
  if (!root) {
    document.addEventListener('DOMContentLoaded', () => installResizeControls(options), { once: true });
    return;
  }
  if (globalThis.localCodexTerminalControls) return;
  globalThis.localCodexTerminalControls = true;

  const activeDocks = new Map();
  let preferredHeight = null;

  function setPaneHeight(pane) {
    if (preferredHeight === null) pane.style.removeProperty(heightProperty);
    else pane.style.setProperty(heightProperty, `${preferredHeight}px`);
  }

  function applyHeight(value) {
    const height = Number(value);
    preferredHeight = Number.isFinite(height) && height > 0 ? height : null;
    for (const { pane } of activeDocks.values()) setPaneHeight(pane);
  }

  function saveHeight(height) {
    const value = height === null ? null : String(Math.round(height));
    applyHeight(value);
    try {
      if (value === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, value);
    } catch {
      // The current window can still resize when browser storage is unavailable.
    }
  }

  try {
    applyHeight(localStorage.getItem(storageKey));
  } catch {
    // Isolated windows may start without browser storage.
  }
  window.addEventListener('storage', (event) => {
    if (event.key === storageKey) applyHeight(event.newValue);
  });

  function addHandle(pane) {
    if (pane.querySelector(`:scope > [${handleAttribute}]`)) return;
    const handle = document.createElement('div');
    const guide = document.createElement('span');
    handle.setAttribute(handleAttribute, '');
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'horizontal');
    handle.setAttribute('aria-label', 'Resize terminal');
    handle.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown Home End Enter');
    handle.title = 'Drag to resize terminal. Double-click to reset.';
    handle.tabIndex = 0;
    guide.setAttribute('aria-hidden', 'true');
    handle.append(guide);

    let drag = null;
    let paint = 0;
    let pointerListeners;
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    function measure() {
      const row = pane.parentElement;
      const rowHeight = row.clientHeight;
      const scale = rowHeight ? row.getBoundingClientRect().height / rowHeight || 1 : 1;
      return {
        scale,
        height: pane.getBoundingClientRect().height / scale,
        min: Math.min(minTerminal, rowHeight / 2),
        max: Math.max(rowHeight / 2, rowHeight - minChat),
      };
    }

    function describeSize({ height, min, max }) {
      handle.setAttribute('aria-valuenow', Math.round(height));
      handle.setAttribute('aria-valuemin', Math.round(min));
      handle.setAttribute('aria-valuemax', Math.round(max));
    }

    function finish(event, commit) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const { height, next } = drag;
      drag = null;
      pointerListeners.abort();
      if (paint) cancelAnimationFrame(paint);
      paint = 0;
      guide.style.removeProperty('transform');
      handle.removeAttribute('data-resizing');
      if (commit && pane.matches(dock) && Math.abs(next - height) >= 1) saveHeight(next);
      if (pane.matches(dock) && pane.parentElement) describeSize(measure());
    }

    handle.addEventListener('focus', () => describeSize(measure()));
    handle.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || event.button !== 0 || drag) return;
      event.preventDefault();
      const size = measure();
      drag = { ...size, next: size.height, pointerId: event.pointerId, startY: event.clientY };
      handle.setAttribute('data-resizing', '');
      pointerListeners = new AbortController();
      const listenerOptions = { capture: true, signal: pointerListeners.signal };
      window.addEventListener('pointermove', onPointerMove, listenerOptions);
      window.addEventListener('pointerup', onPointerUp, listenerOptions);
      window.addEventListener('pointercancel', (event) => finish(event, false), listenerOptions);
      window.addEventListener('blur', () => finish({ pointerId: drag?.pointerId }, false), listenerOptions);
      try {
        handle.setPointerCapture(event.pointerId);
      } catch {
        // Window listeners handle drags if capture is unavailable.
      }
    });
    function updateDrag(event) {
      drag.next = clamp(drag.height + (drag.startY - event.clientY) / drag.scale, drag.min, drag.max);
    }
    function onPointerMove(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (event.pointerType === 'mouse' && !(event.buttons & 1)) {
        finish(event, false);
        return;
      }
      updateDrag(event);
      if (paint) return;
      paint = requestAnimationFrame(() => {
        paint = 0;
        guide.style.transform = `translateY(${drag.height - drag.next}px)`;
      });
    }
    function onPointerUp(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      updateDrag(event);
      finish(event, true);
    }
    handle.addEventListener('dblclick', () => {
      saveHeight(null);
      describeSize(measure());
    });
    handle.addEventListener('keydown', (event) => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter'].includes(event.key)) return;
      const { height, min, max } = measure();
      const step = event.shiftKey ? 48 : 16;
      const sizes = { ArrowUp: height + step, ArrowDown: height - step, Home: min, End: max, Enter: null };
      event.preventDefault();
      event.stopPropagation();
      const next = sizes[event.key];
      if (next === null) saveHeight(null);
      else {
        const bounded = clamp(next, min, max);
        if (Math.abs(bounded - height) >= 1) saveHeight(bounded);
      }
      describeSize(measure());
    });
    pane.append(handle);
    describeSize(measure());
  }

  function activate(tab) {
    if (!tab.matches(activationSelector)) return;
    const pane = tab.closest(paneSelector);
    const row = pane.parentElement;
    const current = activeDocks.get(row);
    if (current?.tab === tab) return;
    current?.release();

    const observer = new MutationObserver(() => {
      if (tab.isConnected && pane.parentElement === row && pane.contains(tab) && tab.matches(activationSelector)) return;
      release();
      // A different terminal tab may already be attached in the same panel.
      const replacement = row.isConnected && row.querySelector(activationSelector);
      if (replacement) activate(replacement);
    });
    function release() {
      observer.disconnect();
      activeDocks.delete(row);
      row.removeAttribute(layoutAttribute);
      pane.removeAttribute(dockAttribute);
      pane.style.removeProperty(heightProperty);
    }
    activeDocks.set(row, { pane, tab, release });
    setPaneHeight(pane);
    row.setAttribute(layoutAttribute, '');
    pane.setAttribute(dockAttribute, '');
    addHandle(pane);

    // Observe only tab visibility and the direct child lists along its ancestor
    // path. Output mutations inside xterm never reach this observer.
    observer.observe(tab, { attributeFilter: ['inert', 'aria-hidden', 'data-tab-id', 'role', 'data-app-shell-tab-panel-controller'] });
    observer.observe(pane, { attributeFilter: ['inert', 'aria-hidden', 'data-app-shell-focus-area'], childList: true });
    for (let parent = tab.parentElement; parent; parent = parent.parentElement) {
      if (parent !== pane) observer.observe(parent, { childList: true });
      if (parent === document.body) break;
    }
  }

  document.addEventListener('animationstart', (event) => {
    if (event.animationName === readyAnimation && event.target instanceof HTMLElement) {
      activate(event.target);
    }
  }, true);
  document.querySelectorAll(activationSelector).forEach(activate);
}

function connect(app, onEvent) {
  const pending = new Map();
  let nextId = 0;
  let buffer = '';
  const input = app.stdio[3];
  const output = app.stdio[4];
  function disconnect(error) {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }
  input.on('error', disconnect);
  output.on('error', disconnect);
  output.on('end', () => disconnect(new Error('The app closed its debugging pipe.')));
  output.setEncoding('utf8');
  output.on('data', (chunk) => {
    const frames = (buffer + chunk).split('\0');
    buffer = frames.pop();
    for (const frame of frames) {
      if (!frame) continue;
      const message = JSON.parse(frame);
      if (!message.id) {
        onEvent(message);
        continue;
      }
      const request = pending.get(message.id);
      if (!request) continue;
      pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    }
  });
  return (method, params = {}, sessionId) => new Promise((fulfill, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve: fulfill, reject });
    input.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}

async function evaluate(send, sessionId, fn, ...args) {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    returnByValue: true,
    awaitPromise: true,
    expression: `(${fn})(...${JSON.stringify(args)})`,
  }, sessionId);
  if (exceptionDetails) throw new Error(result?.description ?? exceptionDetails.text);
  return result.value;
}

async function checkLayout(send, sessionId) {
  const run = (fn, ...args) => evaluate(send, sessionId, fn, ...args);
  const fixtureId = 'local-codex-terminal-check';
  const selectors = { fixtureId, handle, dock, storageKey: resizeOptions.storageKey };
  await send('Page.bringToFront', {}, sessionId);
  try {
    const layout = await run(async ({ fixtureId, handle, dock }) => {
      if (document.readyState === 'loading') {
        await new Promise((done) => document.addEventListener('DOMContentLoaded', done, { once: true }));
      }
      const fixture = document.createElement('main');
      fixture.id = fixtureId;
      fixture.dataset.appShellMainSurface = 'default';
      fixture.style.cssText = 'position:fixed; inset:20px; max-width:900px; max-height:600px; z-index:2147483647; pointer-events:auto';
      fixture.innerHTML = `
        <div style="display:flex;height:100%">
          <div data-app-shell-main-content-layout="thread-edge-scroll" style="flex:1"></div>
          <aside data-app-shell-focus-area="right-panel" style="position:relative;flex-shrink:0;width:320px;height:100%">
            <div style="position:relative;height:100%">
              <div class="absolute inset-0 overflow-hidden" style="position:absolute;inset:0;clip-path:inset(0 20px)">
                <div style="width:320px;border-left:1px solid">
                  <div role="tabpanel" data-app-shell-tab-panel-controller="right" data-tab-id="terminal:test"></div>
                </div>
              </div>
            </div>
          </aside>
        </div>`;
      document.body.append(fixture);
      fixture.pointerLog = [];
      for (const type of ['pointerdown', 'pointermove', 'pointerup', 'gotpointercapture', 'lostpointercapture']) {
        fixture.addEventListener(type, (event) => {
          fixture.pointerLog.push([type, event.target.matches(handle), event.isPrimary, event.button, event.buttons, event.clientX, event.clientY]);
        }, true);
      }
      const row = fixture.firstElementChild;
      const pane = fixture.querySelector('aside');
      const tab = pane.querySelector('[role="tabpanel"]');
      const waitForDock = async () => {
        for (let frame = 0; frame < 12 && !pane.matches(dock); frame++) {
          await new Promise(requestAnimationFrame);
        }
      };
      await waitForDock();
      const width = row.getBoundingClientRect().width;
      const terminalWidth = tab.getBoundingClientRect().width;
      const clip = getComputedStyle(tab.parentElement.parentElement).clipPath;
      const { height, top } = pane.getBoundingClientRect();
      const layout = getComputedStyle(row).flexDirection;
      const belowChat = top >= row.firstElementChild.getBoundingClientRect().bottom;
      tab.setAttribute('inert', '');
      await Promise.resolve();
      const inactiveLayout = getComputedStyle(row).flexDirection;
      tab.removeAttribute('inert');
      await waitForDock();
      tab.dataset.tabId = 'file:test';
      await Promise.resolve();
      const fileLayout = getComputedStyle(row).flexDirection;
      const replacement = tab.cloneNode();
      replacement.dataset.tabId = 'terminal:replacement';
      tab.replaceWith(replacement);
      await waitForDock();
      const replacementLayout = getComputedStyle(row).flexDirection;
      const grip = fixture.querySelector(handle)?.getBoundingClientRect();
      const point = grip ? { x: Math.round(grip.x + grip.width / 2), y: Math.round(grip.y + grip.height / 2) } : null;
      const hitGrip = point && document.elementFromPoint(point.x, point.y)?.matches(handle);
      return { layout, belowChat, width, terminalWidth, height, clip, inactiveLayout, fileLayout, replacementLayout, point, hitGrip };
    }, selectors);
    if (layout.layout !== 'column' || !layout.belowChat || layout.width !== layout.terminalWidth ||
        layout.clip !== 'none' || layout.inactiveLayout !== 'row' || layout.fileLayout !== 'row' ||
        layout.replacementLayout !== 'column' || !layout.hitGrip) {
      throw new Error(`Terminal layout check failed: ${JSON.stringify(layout)}`);
    }
    const { x, y } = layout.point;
    const mouse = (type, y, buttons) => send('Input.dispatchMouseEvent', {
      type, x, y, buttons, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1, pointerType: 'mouse',
    }, sessionId);
    await mouse('mouseMoved', y, 0);
    await mouse('mousePressed', y, 1);
    await mouse('mouseMoved', y - 48, 1);
    const preview = await run(async ({ fixtureId, handle }) => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const fixture = document.getElementById(fixtureId);
      const guide = fixture.querySelector(handle).firstElementChild;
      return { height: fixture.querySelector('aside').getBoundingClientRect().height, guide: guide.style.transform, dragging: guide.parentElement.hasAttribute('data-resizing'), events: fixture.pointerLog };
    }, selectors);
    await mouse('mouseReleased', y - 48, 0);
    const resized = await run(({ fixtureId, handle, storageKey }) => {
      const fixture = document.getElementById(fixtureId);
      const pane = fixture.querySelector('aside');
      const grip = pane.querySelector(handle);
      const height = () => pane.getBoundingClientRect().height;
      const resized = height();
      const saved = Number(localStorage.getItem(storageKey));
      grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      const keyboard = height();
      grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      return { resized, saved, keyboard, reset: height(), cleared: localStorage.getItem(storageKey) === null };
    }, selectors);
    if (Math.abs(preview.height - layout.height) > 1 || preview.guide !== 'translateY(-48px)' ||
        Math.abs(resized.resized - layout.height - 48) > 1 || Math.abs(resized.saved - resized.resized) > 1 ||
        Math.abs(resized.resized - resized.keyboard - 16) > 1 || Math.abs(resized.reset - layout.height) > 1 ||
        !resized.cleared) {
      throw new Error(`Terminal resize check failed: ${JSON.stringify({ layout, preview, resized })}`);
    }
  } finally {
    await run((id) => document.getElementById(id)?.remove(), fixtureId);
  }
  console.log('Verified bottom docking, drag preview, resize, saved height, keyboard controls, and reset in ChatGPT’s renderer.');
}

const args = process.argv.slice(2);
const checking = args[0] === '--check';
const appPath = resolve((checking ? args[1] : args[0]) ?? '/Applications/ChatGPT.app');
const executable = join(appPath, 'Contents/MacOS/ChatGPT');
if (!checking) {
  // macOS can register this binary under its internal name, Codex.
  const processes = spawnSync('/bin/ps', ['-axo', 'comm='], { encoding: 'utf8' });
  if (processes.status !== 0) {
    console.error('Could not check whether ChatGPT is already running. Run this from macOS Terminal.');
    process.exit(1);
  }
  const running = processes.stdout.split('\n').some((line) => {
    const command = line.trim();
    return command === executable || /\/(ChatGPT|Codex)\.app\/Contents\/MacOS\/(ChatGPT|Codex)$/.test(command);
  });
  if (running) {
    console.error('Quit ChatGPT with ⌘Q before starting this launcher.');
    process.exit(2);
  }
}

const profile = checking ? mkdtempSync(join(tmpdir(), 'codex-bottom-terminal-check-')) : null;
const app = spawn(executable, [
  '--remote-debugging-pipe',
  ...(profile ? [`--user-data-dir=${join(profile, 'browser')}`] : []),
], {
  env: profile ? { ...process.env, CODEX_ELECTRON_USER_DATA_PATH: join(profile, 'browser'), CODEX_HOME: join(profile, 'codex') } : process.env,
  stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
});

let ready = false;
let checked = false;
const handled = new Set();
const refreshStyles = new Map();
function fail(error) {
  console.error(error.message);
  process.exitCode = 1;
  app.kill();
}
const timer = setTimeout(() => fail(new Error('ChatGPT did not finish setting up the bottom terminal within 35 seconds.')), 35000);
const send = connect(app, ({ method, params, sessionId }) => {
  if (method === 'Page.frameNavigated') {
    refreshStyles.get(sessionId)?.(params.frame).catch(report);
    return;
  }
  if (method === 'Target.detachedFromTarget') {
    refreshStyles.delete(params.sessionId);
    handled.delete(params.targetId);
    return;
  }
  if (method !== 'Target.targetCreated' && method !== 'Target.targetInfoChanged') return;
  const target = params.targetInfo;
  if (target.type !== 'page' || !target.url.startsWith('app://-/') || handled.has(target.targetId)) return;
  handled.add(target.targetId);
  configure(target.targetId).catch(report);
});

function report(error) {
  console.error(`Could not style a ChatGPT window: ${error.message}`);
}

async function configure(targetId) {
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(${installResizeControls})(${JSON.stringify(resizeOptions)})`,
    worldName: 'Local Codex Terminal Controls',
    runImmediately: true,
  }, sessionId);
  let pendingStyle = Promise.resolve();
  let lastLoader;
  function applyStyles(frame) {
    if (frame.parentId || !frame.url.startsWith('app://-/')) return Promise.resolve();
    if (frame.loaderId === lastLoader) return pendingStyle;
    lastLoader = frame.loaderId;
    pendingStyle = pendingStyle.catch(() => {}).then(async () => {
      if (frame.loaderId !== lastLoader) return;
      await send('DOM.enable', {}, sessionId);
      try {
        await send('CSS.enable', {}, sessionId);
        try {
          const { styleSheetId } = await send('CSS.createStyleSheet', { frameId: frame.id, force: true }, sessionId);
          await send('CSS.setStyleSheetText', { styleSheetId, text: stylesheet }, sessionId);
        } finally {
          // The injected stylesheet survives. Avoid inspecting DOM and styles during terminal output.
          await send('CSS.disable', {}, sessionId);
        }
      } finally {
        await send('DOM.disable', {}, sessionId);
      }
    }).catch((error) => {
      if (frame.loaderId === lastLoader) lastLoader = undefined;
      throw error;
    });
    return pendingStyle;
  }
  refreshStyles.set(sessionId, applyStyles);
  const { frameTree } = await send('Page.getFrameTree', {}, sessionId);
  await applyStyles(frameTree.frame);
  if (!ready) {
    ready = true;
    if (checking) {
      try {
        await checkLayout(send, sessionId);
      } catch (error) {
        fail(error);
        return;
      }
      checked = true;
      clearTimeout(timer);
      app.kill();
    } else {
      clearTimeout(timer);
      console.log('Bottom terminal active. Open a local Codex chat and press ⌘J.');
    }
  }
}

app.once('error', fail);
app.once('close', (code) => {
  clearTimeout(timer);
  if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  if (!process.exitCode && (checking ? !checked : !ready || code)) {
    console.error('ChatGPT exited before the launcher finished successfully.');
    process.exitCode = 1;
  }
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => app.kill(signal));
}
send('Target.setDiscoverTargets', { discover: true }).catch(fail);
