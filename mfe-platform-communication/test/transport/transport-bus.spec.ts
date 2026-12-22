import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommandMessage } from '../../src/contracts/command-message.js';
import type { EventMessage } from '../../src/contracts/event-message.js';
import type { QueryMessage } from '../../src/contracts/query-message.js';
import type { StateMessage } from '../../src/contracts/state-message.js';
import { createBus, type CreateBusOptions } from '../../src/core/bus.js';
import { BusValidationError } from '../../src/core/errors.js';
import { TopicRegistry } from '../../src/core/registry.js';
import { attachStateSync } from '../../src/core/state-sync.js';
import { createSwitchableTransport } from '../../src/transport/switchable-transport.js';
import { createTransportBus } from '../../src/transport/transport-bus.js';
import type { MessageTransport, WireEnvelope } from '../../src/transport/transport.js';
import { CommandMessageSchema } from '../../src/schemas/command-message.schema.js';
import { QueryMessageSchema } from '../../src/schemas/query-message.schema.js';
import { StateMessageSchema } from '../../src/schemas/state-message.schema.js';
import { OrdersFiltersEventSchema } from '../helpers.js';

function isoNow(): string {
  return new Date().toISOString();
}

function eventMessage(
  filter: string,
  messageId = crypto.randomUUID(),
): EventMessage<{ filter: string }> {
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

interface LinkedTransport extends MessageTransport {
  readonly sent: WireEnvelope[];
  peer: LinkedTransport | undefined;
  deliver(envelope: WireEnvelope): void;
}

function createLinkedTransport(mode: MessageTransport['mode']): LinkedTransport {
  const handlers = new Set<(envelope: WireEnvelope) => void>();
  const sent: WireEnvelope[] = [];
  const transport: LinkedTransport = {
    mode,
    sent,
    peer: undefined,
    send(envelope: WireEnvelope): void {
      sent.push(envelope);
      const peer = transport.peer;
      if (!peer) {
        return;
      }
      queueMicrotask(() => {
        peer.deliver(envelope);
      });
    },
    onReceive(handler: (envelope: WireEnvelope) => void) {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
    dispose(): void {
      handlers.clear();
    },
    deliver(envelope: WireEnvelope): void {
      for (const handler of handlers) {
        handler(envelope);
      }
    },
  };
  return transport;
}

function link(a: LinkedTransport, b: LinkedTransport): void {
  a.peer = b;
  b.peer = a;
}

function createDedupeBus(appId: string, extra: Partial<CreateBusOptions> = {}) {
  return createBus({
    appId,
    dispatch: 'sync',
    dedupe: { enabled: true, windowMs: 5_000 },
    validators: {
      'orders:filters-changed': OrdersFiltersEventSchema,
      'orders:refresh': CommandMessageSchema,
      'orders:refresh:ack': OrdersFiltersEventSchema,
      'orders:query': QueryMessageSchema,
      'orders:result': OrdersFiltersEventSchema,
      'person:updated': StateMessageSchema,
    },
    ...extra,
  });
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('createTransportBus', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('delivers a child local publish to the host bus subscriber', async () => {
    const hostLink = createLinkedTransport('CrossOrigin');
    const childLink = createLinkedTransport('CrossOrigin');
    link(hostLink, childLink);
    const hostLocal = createDedupeBus('host');
    const childLocal = createDedupeBus('child');
    const host = createTransportBus({ local: hostLocal, transport: hostLink });
    const child = createTransportBus({ local: childLocal, transport: childLink });
    const received: string[] = [];
    host.subscribe('orders:filters-changed', (message) => {
      received.push(message.messageId);
    });
    const message = eventMessage('open');
    child.publish(message);
    await flush();
    expect(received).toEqual([message.messageId]);
    host.dispose();
    child.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('delivers a host publish to the child subscriber', async () => {
    const hostLink = createLinkedTransport('CrossOrigin');
    const childLink = createLinkedTransport('CrossOrigin');
    link(hostLink, childLink);
    const hostLocal = createDedupeBus('host');
    const childLocal = createDedupeBus('child');
    const host = createTransportBus({ local: hostLocal, transport: hostLink });
    const child = createTransportBus({ local: childLocal, transport: childLink });
    const received: string[] = [];
    child.subscribe('orders:filters-changed', (message) => {
      received.push(message.messageId);
    });
    const message = eventMessage('from-host');
    host.publish(message);
    await flush();
    expect(received).toEqual([message.messageId]);
    host.dispose();
    child.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('T10: delivers the same messageId once when child dedupe is enabled', async () => {
    const hostLink = createLinkedTransport('CrossOrigin');
    const childLink = createLinkedTransport('CrossOrigin');
    link(hostLink, childLink);
    const hostLocal = createDedupeBus('host');
    const childLocal = createDedupeBus('child');
    const host = createTransportBus({ local: hostLocal, transport: hostLink });
    const child = createTransportBus({ local: childLocal, transport: childLink });
    const received: string[] = [];
    child.subscribe('orders:filters-changed', (message) => {
      received.push(message.messageId);
    });
    const message = eventMessage('once');
    child.publish(message);
    await flush();
    childLink.deliver({
      protocolVersion: 1,
      kind: 'publish',
      message,
    });
    await flush();
    expect(received).toEqual([message.messageId]);
    host.dispose();
    child.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('does not echo a duplicate remote messageId under microtask dispatch', async () => {
    const hostLink = createLinkedTransport('CrossOrigin');
    const childLink = createLinkedTransport('CrossOrigin');
    link(hostLink, childLink);
    const hostLocal = createDedupeBus('host', { dispatch: 'microtask' });
    const childLocal = createDedupeBus('child', { dispatch: 'microtask' });
    const host = createTransportBus({ local: hostLocal, transport: hostLink });
    const child = createTransportBus({ local: childLocal, transport: childLink });
    const received: string[] = [];
    child.subscribe('orders:filters-changed', (message) => {
      received.push(message.messageId);
    });
    const message = eventMessage('dup');
    childLink.deliver({
      protocolVersion: 1,
      kind: 'publish',
      message,
    });
    childLink.deliver({
      protocolVersion: 1,
      kind: 'publish',
      message,
    });
    await flush();
    expect(received).toEqual([message.messageId]);
    expect(childLink.sent).toEqual([]);
    host.dispose();
    child.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('T11: does not send a remotely received message back on the transport', async () => {
    const hostLink = createLinkedTransport('CrossOrigin');
    const childLink = createLinkedTransport('CrossOrigin');
    link(hostLink, childLink);
    const hostLocal = createDedupeBus('host');
    const childLocal = createDedupeBus('child');
    const host = createTransportBus({ local: hostLocal, transport: hostLink });
    const child = createTransportBus({ local: childLocal, transport: childLink });
    host.publish(eventMessage('from-host'));
    await flush();
    expect(childLink.sent).toEqual([]);
    host.dispose();
    child.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('T12: resolves request and sendCommand across the transport', async () => {
    const hostLink = createLinkedTransport('CrossOrigin');
    const childLink = createLinkedTransport('CrossOrigin');
    link(hostLink, childLink);
    const hostLocal = createDedupeBus('host');
    const childLocal = createDedupeBus('child');
    const host = createTransportBus({ local: hostLocal, transport: hostLink });
    const child = createTransportBus({ local: childLocal, transport: childLink });
    host.subscribe('orders:query', (message) => {
      host.publish<EventMessage<{ filter: string }>>({
        messageName: 'orders:result',
        messageVersion: 1,
        messageId: crypto.randomUUID(),
        correlationId: message.correlationId,
        causationId: message.messageId,
        source: 'host',
        occurredAtUtc: isoNow(),
        kind: 'event',
        eventKind: 'orders.result',
        sensitivity: 'public',
        payload: { filter: 'done' },
      });
    });
    host.subscribe('orders:refresh', (message) => {
      host.publish<EventMessage<{ filter: string }>>({
        messageName: 'orders:refresh:ack',
        messageVersion: 1,
        messageId: crypto.randomUUID(),
        correlationId: message.correlationId,
        causationId: message.messageId,
        source: 'host',
        occurredAtUtc: isoNow(),
        kind: 'event',
        eventKind: 'orders.refresh.ack',
        sensitivity: 'public',
        payload: { filter: 'ok' },
      });
    });
    const query: QueryMessage<{ q: string }> = {
      messageName: 'orders:query',
      messageVersion: 1,
      messageId: crypto.randomUUID(),
      correlationId: crypto.randomUUID(),
      source: 'child',
      occurredAtUtc: isoNow(),
      kind: 'query',
      queryName: 'orders.query',
      sensitivity: 'public',
      payload: { q: 'open' },
      timeoutMs: 1000,
    };
    const command: CommandMessage<{ force: boolean }> = {
      messageName: 'orders:refresh',
      messageVersion: 1,
      messageId: crypto.randomUUID(),
      correlationId: crypto.randomUUID(),
      source: 'child',
      occurredAtUtc: isoNow(),
      kind: 'command',
      commandName: 'orders.refresh',
      sensitivity: 'internal',
      payload: { force: true },
      ackTimeoutMs: 1000,
    };
    const response = await child.request(query, 1000);
    expect(response.messageName).toBe('orders:result');
    const ack = await child.sendCommand(command);
    expect(ack.accepted).toBe(true);
    host.dispose();
    child.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('T13: rejects a pending request during switchTo with a retriable delivery error', async () => {
    const hostLink = createLinkedTransport('CrossOrigin');
    const childLink = createLinkedTransport('SameOrigin');
    const nextChildLink = createLinkedTransport('CrossOrigin');
    link(hostLink, nextChildLink);
    const hostLocal = createDedupeBus('host');
    const childLocal = createDedupeBus('child');
    const childSwitch = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => childLink,
        CrossOrigin: () => nextChildLink,
      },
    });
    const host = createTransportBus({ local: hostLocal, transport: hostLink });
    const child = createTransportBus({ local: childLocal, transport: childSwitch });
    const query: QueryMessage<{ q: string }> = {
      messageName: 'orders:query',
      messageVersion: 1,
      messageId: crypto.randomUUID(),
      correlationId: crypto.randomUUID(),
      source: 'child',
      occurredAtUtc: isoNow(),
      kind: 'query',
      queryName: 'orders.query',
      sensitivity: 'public',
      payload: { q: 'open' },
      timeoutMs: 1000,
    };
    const pending = child.request(query, 1000);
    const switching = childSwitch.switchTo('CrossOrigin');
    await expect(pending).rejects.toMatchObject({
      name: 'BusValidationError',
      code: 'delivery',
    });
    await expect(pending).rejects.toThrow(/retry/i);
    await switching;
    host.subscribe('orders:query', (message) => {
      host.publish<EventMessage<{ filter: string }>>({
        messageName: 'orders:result',
        messageVersion: 1,
        messageId: crypto.randomUUID(),
        correlationId: message.correlationId,
        causationId: message.messageId,
        source: 'host',
        occurredAtUtc: isoNow(),
        kind: 'event',
        eventKind: 'orders.result',
        sensitivity: 'public',
        payload: { filter: 'retried' },
      });
    });
    const retried = await child.request(
      {
        ...query,
        messageId: crypto.randomUUID(),
        correlationId: crypto.randomUUID(),
      },
      1000,
    );
    expect(retried.messageName).toBe('orders:result');
    host.dispose();
    child.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('does not deliver a remote message rejected by host policy', async () => {
    const hostLink = createLinkedTransport('CrossOrigin');
    const childLink = createLinkedTransport('CrossOrigin');
    link(hostLink, childLink);
    const hostLocal = createDedupeBus('host', {
      policy: () => {
        throw new BusValidationError('blocked by policy', 'unauthorized');
      },
    });
    const childLocal = createDedupeBus('child');
    const host = createTransportBus({ local: hostLocal, transport: hostLink });
    const child = createTransportBus({ local: childLocal, transport: childLink });
    const received: string[] = [];
    host.subscribe('orders:filters-changed', (message) => {
      received.push(message.messageId);
    });
    child.publish(eventMessage('blocked'));
    await flush();
    expect(received).toEqual([]);
    host.dispose();
    child.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('does not deliver a remote message rejected by the host registry', async () => {
    const hostLink = createLinkedTransport('CrossOrigin');
    const childLink = createLinkedTransport('CrossOrigin');
    link(hostLink, childLink);
    const registry = new TopicRegistry();
    registry.register({
      messageName: 'orders:filters-changed',
      allowedPublishers: ['host'],
    });
    const hostLocal = createDedupeBus('host', { registry });
    const childLocal = createDedupeBus('child');
    const host = createTransportBus({ local: hostLocal, transport: hostLink });
    const child = createTransportBus({ local: childLocal, transport: childLink });
    const received: string[] = [];
    host.subscribe('orders:filters-changed', (message) => {
      received.push(message.messageId);
    });
    child.publish(eventMessage('blocked'));
    await flush();
    expect(received).toEqual([]);
    host.dispose();
    child.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('rejects a restricted remote message with the default sensitivity policy', async () => {
    const hostLink = createLinkedTransport('CrossOrigin');
    const childLink = createLinkedTransport('CrossOrigin');
    link(hostLink, childLink);
    const hostLocal = createDedupeBus('host');
    const childLocal = createDedupeBus('child', {
      enableDefaultSensitivityPolicy: false,
    });
    const host = createTransportBus({ local: hostLocal, transport: hostLink });
    const child = createTransportBus({ local: childLocal, transport: childLink });
    const received: string[] = [];
    host.subscribe('orders:filters-changed', (message) => {
      received.push(message.messageId);
    });
    child.publish({
      ...eventMessage('secret'),
      sensitivity: 'restricted',
    });
    await flush();
    expect(received).toEqual([]);
    host.dispose();
    child.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('stops observer and transport handlers after dispose', async () => {
    const hostLink = createLinkedTransport('CrossOrigin');
    const childLink = createLinkedTransport('CrossOrigin');
    link(hostLink, childLink);
    const hostLocal = createDedupeBus('host');
    const childLocal = createDedupeBus('child');
    const host = createTransportBus({ local: hostLocal, transport: hostLink });
    const child = createTransportBus({ local: childLocal, transport: childLink });
    const received: string[] = [];
    child.subscribe('orders:filters-changed', (message) => {
      received.push(message.messageId);
    });
    child.dispose();
    host.publish(eventMessage('after-dispose'));
    await flush();
    expect(received).toEqual([]);
    host.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('does not fail pending requests when switchTo stays on the same mode', async () => {
    const childLink = createLinkedTransport('SameOrigin');
    const childLocal = createDedupeBus('child');
    const childSwitch = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => childLink,
        CrossOrigin: () => createLinkedTransport('CrossOrigin'),
      },
    });
    const child = createTransportBus({ local: childLocal, transport: childSwitch });
    const query: QueryMessage<{ q: string }> = {
      messageName: 'orders:query',
      messageVersion: 1,
      messageId: crypto.randomUUID(),
      correlationId: crypto.randomUUID(),
      source: 'child',
      occurredAtUtc: isoNow(),
      kind: 'query',
      queryName: 'orders.query',
      sensitivity: 'public',
      payload: { q: 'open' },
      timeoutMs: 1000,
    };
    const pending = child.request(query, 50);
    await childSwitch.switchTo('SameOrigin');
    await expect(pending).rejects.toMatchObject({
      name: 'BusValidationError',
      code: 'timeout',
    });
    child.dispose();
    childLocal.dispose();
  });

  it('republishes requested state snapshots after switchTo', async () => {
    const hostLink = createLinkedTransport('SameOrigin');
    const childLink = createLinkedTransport('SameOrigin');
    const nextHostLink = createLinkedTransport('CrossOrigin');
    const nextChildLink = createLinkedTransport('CrossOrigin');
    link(nextHostLink, nextChildLink);
    const hostLocal = createDedupeBus('host');
    const childLocal = createDedupeBus('child');
    const hostSync = attachStateSync(hostLocal, { enabled: true });
    const childSync = attachStateSync(childLocal, { enabled: true });
    const hostSwitch = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => hostLink,
        CrossOrigin: () => nextHostLink,
      },
    });
    const childSwitch = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => childLink,
        CrossOrigin: () => nextChildLink,
      },
    });
    const host = createTransportBus({
      local: hostLocal,
      transport: hostSwitch,
      resyncState: {
        stateKeys: ['person'],
        getSnapshot: (stateKey) => hostSync.getSnapshot(stateKey),
        getRevision: (stateKey) => hostSync.getRevision(stateKey),
        buildReplaceMessage: (stateKey, snapshot, revision) => {
          const message: StateMessage = {
            messageName: 'person:updated',
            messageVersion: 1,
            messageId: crypto.randomUUID(),
            correlationId: crypto.randomUUID(),
            source: 'host',
            occurredAtUtc: isoNow(),
            kind: 'state',
            sensitivity: 'internal',
            stateKey,
            operation: 'replace',
            revision,
            payload: snapshot,
          };
          return message;
        },
      },
    });
    const child = createTransportBus({ local: childLocal, transport: childSwitch });
    host.publish({
      messageName: 'person:updated',
      messageVersion: 1,
      messageId: crypto.randomUUID(),
      correlationId: crypto.randomUUID(),
      source: 'host',
      occurredAtUtc: isoNow(),
      kind: 'state',
      sensitivity: 'internal',
      stateKey: 'person',
      operation: 'replace',
      revision: 5,
      payload: { firstName: 'Ada' },
    });
    await flush();
    expect(childSync.getSnapshot('person')).toBeUndefined();
    await childSwitch.switchTo('CrossOrigin');
    await hostSwitch.switchTo('CrossOrigin');
    await flush();
    expect(childSync.getSnapshot('person')).toEqual({ firstName: 'Ada' });
    expect(childSync.getRevision('person')).toBe(5);
    host.dispose();
    child.dispose();
    hostSync.dispose();
    childSync.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('restores the original switchTo after transport bus dispose', async () => {
    const childLink = createLinkedTransport('SameOrigin');
    const childLocal = createDedupeBus('child');
    const childSwitch = createSwitchableTransport({
      initialMode: 'SameOrigin',
      factories: {
        SameOrigin: () => childLink,
        CrossOrigin: () => createLinkedTransport('CrossOrigin'),
      },
    });
    const child = createTransportBus({ local: childLocal, transport: childSwitch });
    child.dispose();
    const query: QueryMessage<{ q: string }> = {
      messageName: 'orders:query',
      messageVersion: 1,
      messageId: crypto.randomUUID(),
      correlationId: crypto.randomUUID(),
      source: 'child',
      occurredAtUtc: isoNow(),
      kind: 'query',
      queryName: 'orders.query',
      sensitivity: 'public',
      payload: { q: 'open' },
      timeoutMs: 1000,
    };
    const pending = childLocal.request(query, 50);
    await childSwitch.switchTo('CrossOrigin');
    await expect(pending).rejects.toMatchObject({
      name: 'BusValidationError',
      code: 'timeout',
    });
    childLocal.dispose();
  });

  it('documents that transport bus requires dedupe to collapse a repeated remote messageId', async () => {
    const hostLink = createLinkedTransport('CrossOrigin');
    const childLink = createLinkedTransport('CrossOrigin');
    link(hostLink, childLink);
    const hostLocal = createBus({
      appId: 'host',
      dispatch: 'sync',
      validators: {
        'orders:filters-changed': OrdersFiltersEventSchema,
      },
    });
    const childLocal = createBus({
      appId: 'child',
      dispatch: 'sync',
      validators: {
        'orders:filters-changed': OrdersFiltersEventSchema,
      },
    });
    const host = createTransportBus({ local: hostLocal, transport: hostLink });
    const child = createTransportBus({ local: childLocal, transport: childLink });
    const received: string[] = [];
    child.subscribe('orders:filters-changed', (message) => {
      received.push(message.messageId);
    });
    const message = eventMessage('echo');
    childLink.deliver({
      protocolVersion: 1,
      kind: 'publish',
      message,
    });
    childLink.deliver({
      protocolVersion: 1,
      kind: 'publish',
      message,
    });
    await flush();
    expect(received).toEqual([message.messageId, message.messageId]);
    host.dispose();
    child.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });

  it('forwards a reused messageId after a deduped remote echo and the dedupe window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const hostLink = createLinkedTransport('CrossOrigin');
    const childLink = createLinkedTransport('CrossOrigin');
    link(hostLink, childLink);
    const hostLocal = createDedupeBus('host', {
      dedupe: { enabled: true, windowMs: 1_000 },
    });
    const childLocal = createDedupeBus('child', {
      dedupe: { enabled: true, windowMs: 1_000 },
    });
    const host = createTransportBus({ local: hostLocal, transport: hostLink });
    const child = createTransportBus({ local: childLocal, transport: childLink });
    const messageId = '11111111-1111-4111-8111-111111111111';
    childLink.deliver({
      protocolVersion: 1,
      kind: 'publish',
      message: eventMessage('first', messageId),
    });
    childLink.deliver({
      protocolVersion: 1,
      kind: 'publish',
      message: eventMessage('echo', messageId),
    });
    await flush();
    vi.setSystemTime(new Date('2026-01-01T00:00:02.000Z'));
    child.publish(eventMessage('reuse', messageId));
    await flush();
    expect(childLink.sent.map((item) => item.message.messageId)).toContain(messageId);
    host.dispose();
    child.dispose();
    hostLocal.dispose();
    childLocal.dispose();
  });
});
