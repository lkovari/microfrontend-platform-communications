import type { MessageBase } from '../contracts/message-base.js';
import type { Bus, Unsubscribe } from '../core/bus.js';
import { BusValidationError } from '../core/errors.js';
import { MFE_BRIDGE_PROTOCOL_VERSION } from '../core/host-bridge.js';
import { isRemoteMessage, markRemote } from './remote-mark.js';
import type { SwitchableTransport } from './switchable-transport.js';
import type { MessageTransport, WireEnvelope, WireEnvelopeKind } from './transport.js';

export interface TransportStateResync {
  readonly stateKeys: readonly string[];
  readonly getSnapshot: (stateKey: string) => unknown;
  readonly getRevision: (stateKey: string) => number | undefined;
  readonly buildReplaceMessage: (
    stateKey: string,
    snapshot: unknown,
    revision: number,
  ) => MessageBase;
}

export interface CreateTransportBusOptions {
  readonly local: Bus;
  readonly transport: MessageTransport;
  readonly resyncState?: TransportStateResync;
}

function isSwitchableTransport(transport: MessageTransport): transport is SwitchableTransport {
  return typeof Reflect.get(transport, 'switchTo') === 'function';
}

function wireKindForOutgoing(
  message: MessageBase,
  pendingCommandIds: ReadonlySet<string>,
): WireEnvelopeKind {
  if (message.causationId === undefined) {
    return 'publish';
  }
  if (pendingCommandIds.has(message.causationId)) {
    return 'ack';
  }
  return 'response';
}

function envelopeForMessage(
  message: MessageBase,
  pendingCommandIds: ReadonlySet<string>,
): WireEnvelope {
  return {
    protocolVersion: MFE_BRIDGE_PROTOCOL_VERSION,
    kind: wireKindForOutgoing(message, pendingCommandIds),
    message,
  };
}

export function createTransportBus(options: CreateTransportBusOptions): Bus {
  const local = options.local;
  const transport = options.transport;
  const pendingCommandIds = new Set<string>();
  const remoteMessageIds = new Set<string>();
  let disposed = false;
  let restoreSwitchTo: (() => void) | undefined;

  const stopObserving: Unsubscribe = local.observeAll((message) => {
    if (disposed || isRemoteMessage(message) || remoteMessageIds.has(message.messageId)) {
      remoteMessageIds.delete(message.messageId);
      return;
    }
    transport.send(envelopeForMessage(message, pendingCommandIds));
  });

  const stopReceiving: Unsubscribe = transport.onReceive((envelope) => {
    if (disposed) {
      return;
    }
    const alreadyTracked = remoteMessageIds.has(envelope.message.messageId);
    remoteMessageIds.add(envelope.message.messageId);
    try {
      const outcome = local.attemptPublish(markRemote(envelope.message));
      if (outcome.status !== 'delivered' && !alreadyTracked) {
        remoteMessageIds.delete(envelope.message.messageId);
      }
    } catch {
      if (!alreadyTracked) {
        remoteMessageIds.delete(envelope.message.messageId);
      }
    }
  });

  function failPendingForSwitch(): void {
    local.failPendingRequests(
      new BusValidationError('transport switched; retry the request', 'delivery'),
    );
  }

  function republishState(): void {
    const resync = options.resyncState;
    if (!resync) {
      return;
    }
    for (const stateKey of resync.stateKeys) {
      const snapshot = resync.getSnapshot(stateKey);
      if (snapshot === undefined) {
        continue;
      }
      const currentRevision = resync.getRevision(stateKey) ?? 0;
      local.publish(resync.buildReplaceMessage(stateKey, snapshot, currentRevision));
    }
  }

  if (isSwitchableTransport(transport)) {
    const originalSwitchTo = transport.switchTo.bind(transport);
    transport.switchTo = async (mode) => {
      if (disposed) {
        await originalSwitchTo(mode);
        return;
      }
      const modeChanged = mode !== transport.mode;
      if (modeChanged) {
        failPendingForSwitch();
      }
      await originalSwitchTo(mode);
      if (!disposed && modeChanged) {
        republishState();
      }
    };
    restoreSwitchTo = () => {
      transport.switchTo = originalSwitchTo;
    };
  }

  return {
    appId: local.appId,
    publish<M extends MessageBase>(message: M): void {
      local.publish(message);
    },
    attemptPublish<M extends MessageBase>(message: M) {
      return local.attemptPublish(message);
    },
    async sendCommand(command) {
      pendingCommandIds.add(command.messageId);
      try {
        return await local.sendCommand(command);
      } finally {
        pendingCommandIds.delete(command.messageId);
      }
    },
    request: local.request.bind(local),
    subscribe: local.subscribe.bind(local),
    observeAll: local.observeAll.bind(local),
    registerBeforeDeliver: local.registerBeforeDeliver.bind(local),
    failPendingRequests: local.failPendingRequests.bind(local),
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      stopObserving();
      stopReceiving();
      restoreSwitchTo?.();
    },
  };
}
