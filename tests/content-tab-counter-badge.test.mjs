import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createTabCounterBadge,
  initializeTabCounterBadge,
} from '../src/content/tab-counter-badge.js';
import {
  tabCounterChangedMessageType,
  tabCounterSnapshotRequestType,
} from '../src/shared/tab-counter-messages.js';

const root = path.resolve(import.meta.dirname, '..');

test('embedded players do not create a duplicate tab counter or request a tab snapshot', async () => {
  const documentContext = createFakeDocument();
  const badge = await initializeTabCounterBadge({
    documentContext, windowContext: { top: {} },
    runtime: { sendMessage: () => assert.fail('iframe requested a tab counter') },
  });
  assert.equal(badge, null);
  assert.equal(documentContext.body.children.length, 0);
});
const optionsCss = fs.readFileSync(path.join(root, 'src/options/style.css'), 'utf8');
const optionsInterFontImport = "@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');";

test('tab counter badge renders a fixed top-center domain ratio', () => {
  const documentContext = createFakeDocument();
  const badge = createTabCounterBadge({ documentContext });

  badge.update({
    domain: 'example.test',
    sameDomainTabs: 3,
    totalTabsInWindow: 11,
  });

  const host = documentContext.body.children[0];
  const pill = host.shadowRoot.children[1];

  assert.equal(host.id, 'atlas-extension-tab-counter');
  assert.equal(host.style.position, 'fixed');
  assert.equal(host.style.top, '10px');
  assert.equal(host.style.left, '50%');
  assert.equal(host.style.transform, 'translateX(-50%)');
  assert.equal(host.style.pointerEvents, 'none');
  assert.equal(pill.textContent, '3 / 11');
  assert.equal(pill.ariaLabel, '3 tabs on example.test out of 11 tabs in this window');
});

test('tab counter badge loads the same Inter font source as the options page', () => {
  const documentContext = createFakeDocument();
  const badge = createTabCounterBadge({ documentContext });

  badge.update({
    domain: 'example.test',
    sameDomainTabs: 3,
    totalTabsInWindow: 11,
  });

  const shadowStyle = documentContext.body.children[0].shadowRoot.children[0];

  assert.ok(optionsCss.includes(optionsInterFontImport));
  assert.ok(shadowStyle.textContent.trimStart().startsWith(optionsInterFontImport));
});

test('tab counter badge declares a sans-serif stack on the visible pill', () => {
  const documentContext = createFakeDocument();
  const badge = createTabCounterBadge({ documentContext });

  badge.update({
    domain: 'example.test',
    sameDomainTabs: 3,
    totalTabsInWindow: 11,
  });

  const shadowStyle = documentContext.body.children[0].shadowRoot.children[0];

  assert.match(
    shadowStyle.textContent,
    /\.atlas-tab-counter \{[\s\S]*font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;/u,
  );
});

test('tab counter badge hides when the current tab has no domain snapshot', () => {
  const documentContext = createFakeDocument();
  const badge = createTabCounterBadge({ documentContext });

  badge.update({
    domain: 'example.test',
    sameDomainTabs: 1,
    totalTabsInWindow: 4,
  });
  badge.update(null);

  assert.equal(documentContext.body.children[0].style.display, 'none');
});

test('tab counter initialization requests a snapshot and listens for updates', async () => {
  const documentContext = createFakeDocument();
  const runtimeListeners = [];
  const sent = [];
  const runtime = {
    onMessage: {
      addListener(listener) {
        runtimeListeners.push(listener);
      },
    },
    sendMessage(message, callback) {
      sent.push(message);
      callback({
        ok: true,
        payload: {
          domain: 'example.test',
          sameDomainTabs: 2,
          totalTabsInWindow: 8,
        },
      });
    },
  };

  await initializeTabCounterBadge({
    documentContext,
    runtime,
    windowContext: {
      addEventListener() {},
      location: { href: 'https://example.test/current' },
    },
  });

  assert.deepEqual(sent, [{
    currentUrl: 'https://example.test/current',
    type: tabCounterSnapshotRequestType,
  }]);
  assert.equal(documentContext.body.children[0].shadowRoot.children[1].textContent, '2 / 8');

  runtimeListeners[0]({
    payload: {
      domain: 'example.test',
      sameDomainTabs: 4,
      totalTabsInWindow: 9,
    },
    type: tabCounterChangedMessageType,
  });

  assert.equal(documentContext.body.children[0].shadowRoot.children[1].textContent, '4 / 9');
});

test('an earlier tab snapshot cannot hide a counter restored by a newer broadcast', async () => {
  const documentContext = createFakeDocument();
  let receive;
  let reply;
  const started = initializeTabCounterBadge({
    documentContext,
    runtime: {
      onMessage: { addListener(listener) { receive = listener; } },
      sendMessage(_message, callback) { reply = callback; },
    },
  });
  receive({
    type: tabCounterChangedMessageType,
    payload: { domain: 'example.test', sameDomainTabs: 2, totalTabsInWindow: 3 },
  });
  reply({ ok: true, payload: null });
  await started;
  assert.equal(documentContext.body.children[0].style.display, 'block');
});

function createFakeDocument() {
  return {
    body: createFakeElement('body'),
    createElement(tagName) {
      return createFakeElement(tagName, this);
    },
    documentElement: createFakeElement('html'),
  };
}

function createFakeElement(tagName, ownerDocument = null) {
  return {
    children: [],
    id: '',
    ownerDocument,
    parentElement: null,
    shadowRoot: null,
    style: {},
    tagName: tagName.toUpperCase(),
    textContent: '',
    append(...nodes) {
      for (const node of nodes) {
        this.children.push(node);
        node.parentElement = this;
      }
    },
    attachShadow() {
      const root = {
        children: [],
        host: this,
        append(...nodes) {
          for (const node of nodes) {
            this.children.push(node);
            node.parentElement = this;
          }
        },
      };

      this.shadowRoot = root;

      return root;
    },
    setAttribute(name, value) {
      this[name.replace(/-([a-z])/gu, (_match, letter) => letter.toUpperCase())] = value;
    },
  };
}
