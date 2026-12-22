import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EventMessage } from '../../src/contracts/event-message.js';
import { MFE_BRIDGE_PROTOCOL_VERSION } from '../../src/core/host-bridge.js';
import { createCrossOriginTransport } from '../../src/transport/cross-origin-transport.js';
import type { WireEnvelope } from '../../src/transport/transport.js';

const TOKEN = 'cross-origin-token-value';
const PEER_ORIGIN = 'https://remote.example';

function isoNow(): string {
  return new Date().toISOString();
}

function eventMessage(
  filter: string,
  extras: Record<string, unknown> = {},
): EventMessage<Record<string, unknown>> {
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
    payload: { filter, ...extras },
  };
}

function publishEnvelope(message: EventMessage<Record<string, unknown>>): WireEnvelope {
  return {
    protocolVersion: MFE_BRIDGE_PROTOCOL_VERSION,
    kind: 'publish',
    message,
  };
}

function wireData(
  token: string,
  envelope: Record<string, unknown>,
): { token: string; env: Record<string, unknown> } {
  return { token, env: envelope };
}

function validWireEnvelope(message: EventMessage<Record<string, unknown>>): Record<string, unknown> {
  return {
    protocolVersion: MFE_BRIDGE_PROTOCOL_VERSION,
    kind: 'publish',
    message,
  };
}

function dispatchPeerMessage(options: {
  readonly data: unknown;
  readonly origin: string;
  readonly source: MessageEventSource | null;
}): void {
  window.dispatchEvent(
    new MessageEvent('message', {
      data: options.data,
      origin: options.origin,
      source: options.source,
    }),
  );
}

function readPayload(message: WireEnvelope['message']): unknown {
  if ('payload' in message) {
    return message.payload;
  }
  return undefined;
}

function installBrowserPostMessage(peerOrigin: string): void {
  vi.spyOn(window, 'postMessage').mockImplementation(
    (data: unknown, targetOriginOrOptions?: string | WindowPostMessageOptions) => {
      const targetOrigin =
        typeof targetOriginOrOptions === 'string'
          ? targetOriginOrOptions
          : targetOriginOrOptions?.targetOrigin;
      if (targetOrigin !== peerOrigin) {
        return;
      }
      const cloned = structuredClone(data);
      queueMicrotask(() => {
        dispatchPeerMessage({
          data: cloned,
          origin: peerOrigin,
          source: window,
        });
      });
    },
  );
}

describe('createCrossOriginTransport', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('T3: drops a message whose origin does not match peerOrigin', () => {
    const transport = createCrossOriginTransport({
      peer: window,
      peerOrigin: PEER_ORIGIN,
      token: TOKEN,
    });
    const received: WireEnvelope[] = [];
    transport.onReceive((envelope) => {
      received.push(envelope);
    });
    dispatchPeerMessage({
      data: wireData(TOKEN, validWireEnvelope(eventMessage('open'))),
      origin: 'https://evil.example',
      source: window,
    });
    expect(received).toEqual([]);
    transport.dispose();
  });

  it('T4: drops a message whose source is not the peer', () => {
    const transport = createCrossOriginTransport({
      peer: window,
      peerOrigin: PEER_ORIGIN,
      token: TOKEN,
    });
    const received: WireEnvelope[] = [];
    transport.onReceive((envelope) => {
      received.push(envelope);
    });
    dispatchPeerMessage({
      data: wireData(TOKEN, validWireEnvelope(eventMessage('open'))),
      origin: PEER_ORIGIN,
      source: null,
    });
    expect(received).toEqual([]);
    transport.dispose();
  });

  it('T5: drops an invalid schema and still delivers the next valid message', () => {
    const transport = createCrossOriginTransport({
      peer: window,
      peerOrigin: PEER_ORIGIN,
      token: TOKEN,
    });
    const received: string[] = [];
    transport.onReceive((envelope) => {
      received.push(envelope.message.messageId);
    });
    dispatchPeerMessage({
      data: { token: TOKEN, env: { kind: 'publish' } },
      origin: PEER_ORIGIN,
      source: window,
    });
    const message = eventMessage('open');
    dispatchPeerMessage({
      data: wireData(TOKEN, validWireEnvelope(message)),
      origin: PEER_ORIGIN,
      source: window,
    });
    expect(received).toEqual([message.messageId]);
    transport.dispose();
  });

  it('T6: drops a message with the wrong token', () => {
    const transport = createCrossOriginTransport({
      peer: window,
      peerOrigin: PEER_ORIGIN,
      token: TOKEN,
    });
    const received: WireEnvelope[] = [];
    transport.onReceive((envelope) => {
      received.push(envelope);
    });
    dispatchPeerMessage({
      data: wireData('wrong-token-value-xxxx', validWireEnvelope(eventMessage('open'))),
      origin: PEER_ORIGIN,
      source: window,
    });
    expect(received).toEqual([]);
    transport.dispose();
  });

  it('throws when peerOrigin is *', () => {
    expect(() =>
      createCrossOriginTransport({
        peer: window,
        peerOrigin: '*',
        token: TOKEN,
      }),
    ).toThrow(/peerOrigin/i);
  });

  it('throws when peerOrigin is empty', () => {
    expect(() =>
      createCrossOriginTransport({
        peer: window,
        peerOrigin: '',
        token: TOKEN,
      }),
    ).toThrow(/peerOrigin/i);
  });

  it('drops a message with an unknown protocolVersion', () => {
    const transport = createCrossOriginTransport({
      peer: window,
      peerOrigin: PEER_ORIGIN,
      token: TOKEN,
    });
    const received: WireEnvelope[] = [];
    transport.onReceive((envelope) => {
      received.push(envelope);
    });
    dispatchPeerMessage({
      data: wireData(TOKEN, {
        protocolVersion: 99,
        kind: 'publish',
        message: eventMessage('open'),
      }),
      origin: PEER_ORIGIN,
      source: window,
    });
    expect(received).toEqual([]);
    transport.dispose();
  });

  it('passes the exact peerOrigin as the postMessage targetOrigin', () => {
    const postMessage = vi.fn();
    const peer = window;
    const spy = vi.spyOn(peer, 'postMessage').mockImplementation(postMessage);
    const transport = createCrossOriginTransport({
      peer,
      peerOrigin: PEER_ORIGIN,
      token: TOKEN,
    });
    const envelope = publishEnvelope(eventMessage('open'));
    transport.send(envelope);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[1]).toBe(PEER_ORIGIN);
    expect(spy.mock.calls[0]?.[1]).not.toBe('*');
    transport.dispose();
  });

  it('does not deliver events after dispose', () => {
    const transport = createCrossOriginTransport({
      peer: window,
      peerOrigin: PEER_ORIGIN,
      token: TOKEN,
    });
    const received: string[] = [];
    transport.onReceive((envelope) => {
      received.push(envelope.message.messageId);
    });
    transport.dispose();
    dispatchPeerMessage({
      data: wireData(TOKEN, validWireEnvelope(eventMessage('open'))),
      origin: PEER_ORIGIN,
      source: window,
    });
    expect(received).toEqual([]);
  });

  it('does not write the token into console output', () => {
    const spies = [
      vi.spyOn(console, 'log').mockImplementation(() => undefined),
      vi.spyOn(console, 'info').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
      vi.spyOn(console, 'debug').mockImplementation(() => undefined),
    ];
    const transport = createCrossOriginTransport({
      peer: window,
      peerOrigin: PEER_ORIGIN,
      token: TOKEN,
    });
    transport.onReceive(() => undefined);
    dispatchPeerMessage({
      data: wireData('wrong-token-value-xxxx', validWireEnvelope(eventMessage('open'))),
      origin: PEER_ORIGIN,
      source: window,
    });
    transport.send(publishEnvelope(eventMessage('open')));
    const dumped = spies.flatMap((spy) => spy.mock.calls.flat()).map((value) => String(value));
    expect(dumped.join('\n')).not.toContain(TOKEN);
    expect(dumped.join('\n')).not.toContain('wrong-token-value-xxxx');
    transport.dispose();
  });

  it('keeps the listener alive after send fails on a non-cloneable payload', () => {
    installBrowserPostMessage(PEER_ORIGIN);
    const transport = createCrossOriginTransport({
      peer: window,
      peerOrigin: PEER_ORIGIN,
      token: TOKEN,
    });
    const received: string[] = [];
    transport.onReceive((envelope) => {
      received.push(envelope.message.messageId);
    });
    const poison = eventMessage('open');
    Object.defineProperty(poison.payload, 'fn', {
      enumerable: true,
      value: () => undefined,
    });
    expect(() => transport.send(publishEnvelope(poison))).toThrow();
    const message = eventMessage('after-clone-error');
    dispatchPeerMessage({
      data: wireData(TOKEN, validWireEnvelope(message)),
      origin: PEER_ORIGIN,
      source: window,
    });
    expect(received).toEqual([message.messageId]);
    transport.dispose();
  });

  it('delivers a structured-clone copy whose content matches the sent payload', async () => {
    installBrowserPostMessage(PEER_ORIGIN);
    const transport = createCrossOriginTransport({
      peer: window,
      peerOrigin: PEER_ORIGIN,
      token: TOKEN,
    });
    const received: WireEnvelope[] = [];
    transport.onReceive((envelope) => {
      received.push(envelope);
    });
    const message = eventMessage('cloned');
    const envelope = publishEnvelope(message);
    transport.send(envelope);
    await vi.waitFor(() => {
      expect(received).toHaveLength(1);
    });
    const delivered = received[0]?.message;
    expect(delivered).toBeDefined();
    expect(delivered).not.toBe(message);
    expect(delivered === undefined ? undefined : readPayload(delivered)).not.toBe(message.payload);
    expect(delivered).toMatchObject({
      messageId: message.messageId,
      payload: { filter: 'cloned' },
    });
    transport.dispose();
  });

  it('records structured-clone behavior for an undefined object field', async () => {
    installBrowserPostMessage(PEER_ORIGIN);
    const transport = createCrossOriginTransport({
      peer: window,
      peerOrigin: PEER_ORIGIN,
      token: TOKEN,
    });
    const received: WireEnvelope[] = [];
    transport.onReceive((envelope) => {
      received.push(envelope);
    });
    const message = eventMessage('open', { extra: undefined });
    transport.send(publishEnvelope(message));
    await vi.waitFor(() => {
      expect(received).toHaveLength(1);
    });
    const delivered = received[0]?.message;
    const payload = delivered === undefined ? undefined : readPayload(delivered);
    expect(payload).toEqual({ filter: 'open', extra: undefined });
    expect(payload !== null && typeof payload === 'object' && 'extra' in payload).toBe(true);
    transport.dispose();
  });
});
