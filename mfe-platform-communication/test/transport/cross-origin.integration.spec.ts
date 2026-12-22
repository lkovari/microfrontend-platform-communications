import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EventMessage } from '../../src/contracts/event-message.js';
import { createBus } from '../../src/core/bus.js';
import { createHostBridge } from '../../src/core/host-bridge.js';
import { createCrossOriginTransport } from '../../src/transport/cross-origin-transport.js';
import { createSameOriginTransport } from '../../src/transport/same-origin-transport.js';
import { createTransportBus } from '../../src/transport/transport-bus.js';
import { OrdersFiltersEventSchema } from '../helpers.js';

const TOKEN = 'integration-token';
const HOST_ORIGIN = 'https://host.example';
const CHILD_ORIGIN = 'https://child.example';

function isoNow(): string {
  return new Date().toISOString();
}

function eventMessage(filter: string): EventMessage<{ filter: string }> {
  return {
    messageName: 'orders:filters-changed',
    messageVersion: 1,
    messageId: crypto.randomUUID(),
    correlationId: crypto.randomUUID(),
    source: 'remote-orders',
    occurredAtUtc: isoNow(),
    kind: 'event',
    eventKind: 'orders.filters-changed',
    sensitivity: 'public',
    payload: { filter },
  };
}

interface PeerWindow {
  readonly location: { readonly origin: string };
  bindSender(sender: PeerWindow, senderOrigin: string): void;
  postMessage(data: unknown, targetOriginOrOptions?: string | WindowPostMessageOptions): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

function createPeerWindow(origin: string): PeerWindow {
  const listeners = new Set<(event: MessageEvent) => void>();
  let sender: PeerWindow | undefined;
  let senderOrigin: string | undefined;
  return {
    location: { origin },
    bindSender(nextSender: PeerWindow, nextSenderOrigin: string): void {
      sender = nextSender;
      senderOrigin = nextSenderOrigin;
    },
    postMessage(data: unknown, targetOriginOrOptions?: string | WindowPostMessageOptions): void {
      const targetOrigin =
        typeof targetOriginOrOptions === 'string'
          ? targetOriginOrOptions
          : targetOriginOrOptions?.targetOrigin;
      if (sender === undefined || senderOrigin === undefined || targetOrigin !== origin) {
        return;
      }
      const cloned = structuredClone(data);
      const eventSource = sender;
      const eventOrigin = senderOrigin;
      queueMicrotask(() => {
        const event = new MessageEvent('message', {
          data: cloned,
          origin: eventOrigin,
        });
        Object.defineProperty(event, 'source', { value: eventSource });
        for (const listener of listeners) {
          listener(event);
        }
      });
    },
    addEventListener(type: 'message', listener: (event: MessageEvent) => void): void {
      if (type === 'message') {
        listeners.add(listener);
      }
    },
    removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void {
      if (type === 'message') {
        listeners.delete(listener);
      }
    },
  };
}

describe('transport integration', () => {
  afterEach(() => {
    delete window.__MFE_BRIDGE__;
    vi.restoreAllMocks();
  });

  it('I1: CrossOrigin publish round-trips between host and child transport buses', async () => {
    const hostWindow = createPeerWindow(HOST_ORIGIN);
    const childWindow = createPeerWindow(CHILD_ORIGIN);
    hostWindow.bindSender(childWindow, CHILD_ORIGIN);
    childWindow.bindSender(hostWindow, HOST_ORIGIN);
    const hostLocal = createBus({
      appId: 'host',
      dispatch: 'sync',
      dedupe: { enabled: true, windowMs: 5_000 },
      validators: { 'orders:filters-changed': OrdersFiltersEventSchema },
    });
    const childLocal = createBus({
      appId: 'child',
      dispatch: 'sync',
      dedupe: { enabled: true, windowMs: 5_000 },
      validators: { 'orders:filters-changed': OrdersFiltersEventSchema },
    });
    const hostTransport = createCrossOriginTransport({
      peer: childWindow,
      peerOrigin: CHILD_ORIGIN,
      token: TOKEN,
      localWindow: hostWindow,
    });
    const childTransport = createCrossOriginTransport({
      peer: hostWindow,
      peerOrigin: HOST_ORIGIN,
      token: TOKEN,
      localWindow: childWindow,
    });
    const host = createTransportBus({ local: hostLocal, transport: hostTransport });
    const child = createTransportBus({ local: childLocal, transport: childTransport });
    const hostReceived: string[] = [];
    const childReceived: string[] = [];
    host.subscribe('orders:filters-changed', (message) => {
      hostReceived.push(message.messageId);
    });
    child.subscribe('orders:filters-changed', (message) => {
      childReceived.push(message.messageId);
    });
    const fromChild = eventMessage('from-child');
    const fromHost = eventMessage('from-host');
    child.publish(fromChild);
    host.publish(fromHost);
    await vi.waitFor(() => {
      expect(hostReceived).toContain(fromChild.messageId);
      expect(childReceived).toContain(fromHost.messageId);
    });
    expect(hostReceived.filter((id) => id === fromChild.messageId)).toHaveLength(1);
    expect(childReceived.filter((id) => id === fromHost.messageId)).toHaveLength(1);
    host.dispose();
    child.dispose();
    hostTransport.dispose();
    childTransport.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('SameOrigin parent-child round-trip uses the parent bridge', async () => {
    const parentBus = createBus({
      appId: 'host',
      dispatch: 'sync',
      dedupe: { enabled: true, windowMs: 5_000 },
      validators: { 'orders:filters-changed': OrdersFiltersEventSchema },
    });
    const bridge = createHostBridge({
      appId: 'host',
      bus: parentBus,
      remotes: ['remote-orders'],
      accessToken: TOKEN,
    });
    const childLocal = createBus({
      appId: 'child',
      dispatch: 'sync',
      dedupe: { enabled: true, windowMs: 5_000 },
      validators: { 'orders:filters-changed': OrdersFiltersEventSchema },
    });
    const childTransport = createSameOriginTransport({
      parentWindow: window,
      token: TOKEN,
    });
    const child = createTransportBus({ local: childLocal, transport: childTransport });
    const parentReceived: string[] = [];
    const childReceived: string[] = [];
    parentBus.subscribe('orders:filters-changed', (message) => {
      parentReceived.push(message.messageId);
    });
    child.subscribe('orders:filters-changed', (message) => {
      childReceived.push(message.messageId);
    });
    const fromChild = eventMessage('child');
    const fromParent = eventMessage('parent');
    child.publish(fromChild);
    parentBus.publish(fromParent);
    await Promise.resolve();
    expect(parentReceived).toContain(fromChild.messageId);
    expect(childReceived).toContain(fromParent.messageId);
    child.dispose();
    childTransport.dispose();
    childLocal.dispose();
    bridge.dispose();
    parentBus.dispose();
  });

  it('does not register a message listener when TransportMode is unset', () => {
    const addListener = vi.spyOn(window, 'addEventListener');
    const bus = createBus({
      appId: 'host',
      dispatch: 'sync',
      validators: { 'orders:filters-changed': OrdersFiltersEventSchema },
    });
    const bridge = createHostBridge({
      appId: 'host',
      bus,
      remotes: ['remote-orders'],
    });
    const messageListeners = addListener.mock.calls.filter((call) => call[0] === 'message');
    expect(messageListeners).toEqual([]);
    bridge.dispose();
    bus.dispose();
  });
});
