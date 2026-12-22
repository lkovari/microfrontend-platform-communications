import { describe, expect, it } from 'vitest';
import { MFE_BRIDGE_PROTOCOL_VERSION } from '../../src/core/host-bridge.js';
import { createCrossOriginTransport } from '../../src/transport/cross-origin-transport.js';
import { createSwitchableTransport } from '../../src/transport/switchable-transport.js';
import type { MessageTransport, TransportMode, WireEnvelope } from '../../src/transport/transport.js';

const TOKEN = 'switch-token';
const PEER_ORIGIN = 'https://remote.example';

function envelope(id: string): WireEnvelope {
  return {
    protocolVersion: MFE_BRIDGE_PROTOCOL_VERSION,
    kind: 'publish',
    message: {
      messageName: 'orders:filters-changed',
      messageVersion: 1,
      messageId: id,
      correlationId: '22222222-2222-4222-8222-222222222222',
      source: 'remote-orders',
      occurredAtUtc: new Date().toISOString(),
      kind: 'event',
      sensitivity: 'public',
    },
  };
}

interface FakeTransport extends MessageTransport {
  readonly sent: WireEnvelope[];
  readonly disposed: { value: boolean };
  emit(envelope: WireEnvelope): void;
}

function createFakeTransport(mode: TransportMode): FakeTransport {
  const sent: WireEnvelope[] = [];
  const disposed = { value: false };
  const handlers = new Set<(envelope: WireEnvelope) => void>();
  return {
    mode,
    sent,
    disposed,
    send(next: WireEnvelope): void {
      if (disposed.value) {
        throw new Error('fake transport disposed');
      }
      sent.push(next);
    },
    onReceive(handler: (envelope: WireEnvelope) => void) {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
    dispose(): void {
      disposed.value = true;
      handlers.clear();
    },
    emit(next: WireEnvelope): void {
      for (const handler of handlers) {
        handler(next);
      }
    },
  };
}

describe('createSwitchableTransport', () => {
  it('T7: flushes three sends FIFO onto the new transport after switchTo', async () => {
    const same = createFakeTransport('SameOrigin');
    const cross = createFakeTransport('CrossOrigin');
    const transport = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => same,
        CrossOrigin: () => cross,
      },
    });
    const switching = transport.switchTo('CrossOrigin');
    transport.send(envelope('11111111-1111-4111-8111-111111111111'));
    transport.send(envelope('11111111-1111-4111-8111-111111111112'));
    transport.send(envelope('11111111-1111-4111-8111-111111111113'));
    expect(same.sent).toEqual([]);
    expect(cross.sent).toEqual([]);
    await switching;
    expect(cross.sent.map((item) => item.message.messageId)).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '11111111-1111-4111-8111-111111111112',
      '11111111-1111-4111-8111-111111111113',
    ]);
    transport.dispose();
  });

  it('T8: switchTo the current mode is a no-op and does not dispose the active transport', async () => {
    const same = createFakeTransport('SameOrigin');
    const transport = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => same,
        CrossOrigin: () => createFakeTransport('CrossOrigin'),
      },
    });
    await transport.switchTo('SameOrigin');
    expect(same.disposed.value).toBe(false);
    expect(transport.mode).toBe('SameOrigin');
    transport.send(envelope('11111111-1111-4111-8111-111111111111'));
    expect(same.sent).toHaveLength(1);
    transport.dispose();
  });

  it('T9: switching away from CrossOrigin removes the old listener', async () => {
    const firstPeer = window;
    const cross = createCrossOriginTransport({
      peer: firstPeer,
      peerOrigin: PEER_ORIGIN,
      token: TOKEN,
    });
    const same = createFakeTransport('SameOrigin');
    const transport = createSwitchableTransport({
      initialMode: 'CrossOrigin',
      factories: {
        SameOrigin: () => same,
        CrossOrigin: () => cross,
      },
    });
    const received: string[] = [];
    transport.onReceive((item) => {
      received.push(item.message.messageId);
    });
    await transport.switchTo('SameOrigin');
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          token: TOKEN,
          env: envelope('11111111-1111-4111-8111-111111111111'),
        },
        origin: PEER_ORIGIN,
        source: firstPeer,
      }),
    );
    expect(received).toEqual([]);
    transport.dispose();
  });

  it('keeps the same onReceive handler after switchTo', async () => {
    const same = createFakeTransport('SameOrigin');
    const cross = createFakeTransport('CrossOrigin');
    const transport = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => same,
        CrossOrigin: () => cross,
      },
    });
    const received: string[] = [];
    transport.onReceive((item) => {
      received.push(item.message.messageId);
    });
    same.emit(envelope('11111111-1111-4111-8111-111111111111'));
    await transport.switchTo('CrossOrigin');
    cross.emit(envelope('11111111-1111-4111-8111-111111111112'));
    expect(received).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '11111111-1111-4111-8111-111111111112',
    ]);
    transport.dispose();
  });

  it('reports the current mode from the mode getter', async () => {
    const transport = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => createFakeTransport('SameOrigin'),
        CrossOrigin: () => createFakeTransport('CrossOrigin'),
      },
    });
    expect(transport.mode).toBe('SameOrigin');
    await transport.switchTo('CrossOrigin');
    expect(transport.mode).toBe('CrossOrigin');
    transport.dispose();
  });

  it('dispose clears handlers and the active transport', () => {
    const same = createFakeTransport('SameOrigin');
    const transport = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => same,
        CrossOrigin: () => createFakeTransport('CrossOrigin'),
      },
    });
    const received: string[] = [];
    transport.onReceive((item) => {
      received.push(item.message.messageId);
    });
    transport.dispose();
    same.emit(envelope('11111111-1111-4111-8111-111111111111'));
    expect(received).toEqual([]);
    expect(same.disposed.value).toBe(true);
  });

  it('propagates a factory error, keeps the outbox, and does not stay paused', async () => {
    const same = createFakeTransport('SameOrigin');
    const cross = createFakeTransport('CrossOrigin');
    let failNextCross = true;
    const transport = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => same,
        CrossOrigin: () => {
          if (failNextCross) {
            failNextCross = false;
            throw new Error('factory failed');
          }
          return cross;
        },
      },
    });
    const switching = transport.switchTo('CrossOrigin');
    transport.send(envelope('11111111-1111-4111-8111-111111111111'));
    await expect(switching).rejects.toThrow(/factory failed/);
    expect(transport.mode).toBe('SameOrigin');
    expect(same.disposed.value).toBe(false);
    expect(same.sent.map((item) => item.message.messageId)).toEqual([
      '11111111-1111-4111-8111-111111111111',
    ]);
    transport.send(envelope('11111111-1111-4111-8111-111111111113'));
    expect(same.sent.map((item) => item.message.messageId)).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '11111111-1111-4111-8111-111111111113',
    ]);
    await transport.switchTo('CrossOrigin');
    transport.send(envelope('11111111-1111-4111-8111-111111111112'));
    expect(cross.sent.map((item) => item.message.messageId)).toEqual([
      '11111111-1111-4111-8111-111111111112',
    ]);
    transport.dispose();
  });

  it('does not recreate a transport when dispose runs during switchTo', async () => {
    const same = createFakeTransport('SameOrigin');
    const cross = createFakeTransport('CrossOrigin');
    const transport = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => same,
        CrossOrigin: () => cross,
      },
    });
    const switching = transport.switchTo('CrossOrigin');
    transport.dispose();
    await expect(switching).rejects.toThrow(/disposed/i);
    expect(cross.disposed.value).toBe(false);
    expect(same.disposed.value).toBe(true);
  });

  it('keeps the unsent outbox tail when flush send fails', async () => {
    const same = createFakeTransport('SameOrigin');
    let failFirst = true;
    const sent: string[] = [];
    const cross: FakeTransport = {
      ...createFakeTransport('CrossOrigin'),
      send(next: WireEnvelope): void {
        if (failFirst) {
          failFirst = false;
          throw new Error('flush failed');
        }
        sent.push(next.message.messageId);
      },
    };
    const transport = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => same,
        CrossOrigin: () => cross,
      },
    });
    const switching = transport.switchTo('CrossOrigin');
    transport.send(envelope('11111111-1111-4111-8111-111111111111'));
    transport.send(envelope('11111111-1111-4111-8111-111111111112'));
    await expect(switching).rejects.toThrow(/flush failed/);
    transport.send(envelope('11111111-1111-4111-8111-111111111113'));
    expect(sent).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '11111111-1111-4111-8111-111111111112',
      '11111111-1111-4111-8111-111111111113',
    ]);
    await transport.switchTo('CrossOrigin');
    transport.send(envelope('11111111-1111-4111-8111-111111111114'));
    expect(sent).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '11111111-1111-4111-8111-111111111112',
      '11111111-1111-4111-8111-111111111113',
      '11111111-1111-4111-8111-111111111114',
    ]);
    transport.dispose();
  });

  it('does not resend the outbox head when a receive handler sends during flush', async () => {
    const sent: string[] = [];
    const cross = createFakeTransport('CrossOrigin');
    const sameHandlers = new Set<(envelope: WireEnvelope) => void>();
    const same: FakeTransport = {
      mode: 'SameOrigin',
      sent: [],
      disposed: { value: false },
      send(next: WireEnvelope): void {
        sent.push(next.message.messageId);
        for (const handler of sameHandlers) {
          handler(next);
        }
      },
      onReceive(handler: (envelope: WireEnvelope) => void) {
        sameHandlers.add(handler);
        return () => {
          sameHandlers.delete(handler);
        };
      },
      dispose(): void {
        sameHandlers.clear();
      },
      emit(next: WireEnvelope): void {
        for (const handler of sameHandlers) {
          handler(next);
        }
      },
    };
    const transport = createSwitchableTransport({
      initialMode: 'CrossOrigin',
      factories: {
        SameOrigin: () => same,
        CrossOrigin: () => cross,
      },
    });
    let replied = false;
    transport.onReceive((item) => {
      if (!replied && item.message.messageId === '11111111-1111-4111-8111-111111111111') {
        replied = true;
        transport.send(envelope('11111111-1111-4111-8111-111111111199'));
      }
    });
    const switching = transport.switchTo('SameOrigin');
    transport.send(envelope('11111111-1111-4111-8111-111111111111'));
    transport.send(envelope('11111111-1111-4111-8111-111111111112'));
    await switching;
    expect(sent).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '11111111-1111-4111-8111-111111111112',
      '11111111-1111-4111-8111-111111111199',
    ]);
    transport.dispose();
  });

  it('honors a later switchTo issued while another switch is in flight', async () => {
    const same = createFakeTransport('SameOrigin');
    const cross = createFakeTransport('CrossOrigin');
    const transport = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => same,
        CrossOrigin: () => cross,
      },
    });
    const first = transport.switchTo('CrossOrigin');
    const second = transport.switchTo('SameOrigin');
    await Promise.all([first, second]);
    expect(transport.mode).toBe('SameOrigin');
    transport.dispose();
  });
});
