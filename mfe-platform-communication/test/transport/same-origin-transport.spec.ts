import { afterEach, describe, expect, it } from 'vitest';
import type { EventMessage } from '../../src/contracts/event-message.js';
import { createBus } from '../../src/core/bus.js';
import {
  createHostBridge,
  MFE_BRIDGE_PROTOCOL_VERSION,
} from '../../src/core/host-bridge.js';
import { createSameOriginTransport } from '../../src/transport/same-origin-transport.js';
import type { WireEnvelope } from '../../src/transport/transport.js';
import { OrdersFiltersEventSchema } from '../helpers.js';

const TOKEN = 'same-origin-token';

function isoNow(): string {
  return new Date().toISOString();
}

function eventMessage(filter: string, messageId = crypto.randomUUID()): EventMessage<{ filter: string }> {
  return {
    messageName: 'orders:filters-changed',
    messageVersion: 1,
    messageId,
    correlationId: crypto.randomUUID(),
    source: 'remote-orders',
    occurredAtUtc: isoNow(),
    kind: 'event',
    eventKind: 'orders.filters-changed',
    sensitivity: 'public',
    payload: { filter },
  };
}

function publishEnvelope(message: EventMessage<{ filter: string }>): WireEnvelope {
  return {
    protocolVersion: MFE_BRIDGE_PROTOCOL_VERSION,
    kind: 'publish',
    message,
  };
}

function createParentRuntime(accessToken?: string) {
  const bus = createBus({
    appId: 'shell-host',
    dispatch: 'sync',
    validators: {
      'orders:filters-changed': OrdersFiltersEventSchema,
    },
  });
  const bridge = createHostBridge({
    appId: 'shell-host',
    bus,
    remotes: ['remote-orders'],
    ...(accessToken === undefined ? {} : { accessToken }),
  });
  return { bus, bridge };
}

describe('createSameOriginTransport', () => {
  afterEach(() => {
    delete window.__MFE_BRIDGE__;
  });

  it('T1: child send appears on the parent bus subscriber', () => {
    const { bus, bridge } = createParentRuntime(TOKEN);
    const received: string[] = [];
    bus.subscribe('orders:filters-changed', (message) => {
      if (message.kind === 'event' && 'payload' in message) {
        const payload = message.payload;
        if (payload !== null && typeof payload === 'object' && 'filter' in payload) {
          const filter = payload.filter;
          if (typeof filter === 'string') {
            received.push(filter);
          }
        }
      }
    });
    const transport = createSameOriginTransport({
      parentWindow: window,
      token: TOKEN,
    });
    transport.send(publishEnvelope(eventMessage('open')));
    expect(received).toEqual(['open']);
    transport.dispose();
    bridge.dispose();
    bus.dispose();
  });

  it('T2: parent publish reaches the child transport onReceive handler', () => {
    const { bus, bridge } = createParentRuntime(TOKEN);
    const transport = createSameOriginTransport({
      parentWindow: window,
      token: TOKEN,
    });
    const received: WireEnvelope[] = [];
    transport.onReceive((envelope) => {
      received.push(envelope);
    });
    const message = eventMessage('closed');
    bus.publish(message);
    expect(received).toHaveLength(1);
    expect(received[0]?.message.messageId).toBe(message.messageId);
    expect(received[0]?.protocolVersion).toBe(MFE_BRIDGE_PROTOCOL_VERSION);
    transport.dispose();
    bridge.dispose();
    bus.dispose();
  });

  it('throws when the parent bridge is missing', () => {
    expect(() =>
      createSameOriginTransport({
        parentWindow: window,
        token: TOKEN,
      }),
    ).toThrow(/parent.*bridge|__MFE_BRIDGE__/i);
  });

  it('throws when the parent bridge is invalid', () => {
    Object.defineProperty(window, '__MFE_BRIDGE__', {
      configurable: true,
      value: { protocolVersion: 1 },
    });
    expect(() =>
      createSameOriginTransport({
        parentWindow: window,
        token: TOKEN,
      }),
    ).toThrow(/parent.*bridge|__MFE_BRIDGE__/i);
  });

  it('does not treat a wrong token tryPublish as success', () => {
    const { bus, bridge } = createParentRuntime(TOKEN);
    expect(() => {
      const transport = createSameOriginTransport({
        parentWindow: window,
        token: 'wrong-token',
      });
      transport.send(publishEnvelope(eventMessage('open')));
    }).toThrow();
    bridge.dispose();
    bus.dispose();
  });

  it('does not call the receive handler after dispose', () => {
    const { bus, bridge } = createParentRuntime(TOKEN);
    const transport = createSameOriginTransport({
      parentWindow: window,
      token: TOKEN,
    });
    const received: string[] = [];
    transport.onReceive((envelope) => {
      received.push(envelope.message.messageId);
    });
    transport.dispose();
    bus.publish(eventMessage('after-dispose'));
    expect(received).toEqual([]);
    bridge.dispose();
    bus.dispose();
  });

  it('throws a clear error when parentWindow is missing', () => {
    expect(() =>
      createSameOriginTransport({
        parentWindow: undefined,
        token: TOKEN,
      }),
    ).toThrow(/parent window/i);
  });
});
