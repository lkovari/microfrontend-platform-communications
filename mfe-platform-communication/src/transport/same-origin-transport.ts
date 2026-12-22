import type { MessageBase } from '../contracts/message-base.js';
import type { Bus, Unsubscribe } from '../core/bus.js';
import {
  isValidMfeBridgeHandle,
  MFE_BRIDGE_PROTOCOL_VERSION,
  type MfeBridgeHandle,
} from '../core/host-bridge.js';
import type { MessageTransport, WireEnvelope, WireEnvelopeKind } from './transport.js';
import { WireEnvelopeSchema } from './wire-schema.js';

export interface CreateSameOriginTransportOptions {
  readonly parentWindow: Window | null | undefined;
  readonly token: string;
  readonly localWindow?: Window;
}

function wireKindForMessage(message: MessageBase): WireEnvelopeKind {
  if (message.causationId === undefined) {
    return 'publish';
  }
  if (message.kind === 'command') {
    return 'ack';
  }
  return 'response';
}

function envelopeFromMessage(message: MessageBase): WireEnvelope {
  return {
    protocolVersion: MFE_BRIDGE_PROTOCOL_VERSION,
    kind: wireKindForMessage(message),
    message,
  };
}

function requireParentWindow(parentWindow: Window | null | undefined): Window {
  if (parentWindow === null || parentWindow === undefined) {
    throw new Error('SameOrigin transport requires a parent window');
  }
  return parentWindow;
}

function requireParentBridge(parentWindow: Window): MfeBridgeHandle {
  const bridge = parentWindow.__MFE_BRIDGE__;
  if (!isValidMfeBridgeHandle(bridge)) {
    throw new Error(
      'SameOrigin transport requires a valid parent window.__MFE_BRIDGE__ handle',
    );
  }
  return bridge;
}

export function createSameOriginTransport(
  options: CreateSameOriginTransportOptions,
): MessageTransport {
  const parentWindow = requireParentWindow(options.parentWindow);
  const bridge = requireParentBridge(parentWindow);
  const parentBus: Bus = bridge.getBus(options.token);
  const handlers = new Set<(envelope: WireEnvelope) => void>();
  let disposed = false;

  const stopObserving: Unsubscribe = parentBus.observeAll((message) => {
    if (disposed) {
      return;
    }
    const envelope = envelopeFromMessage(message);
    for (const handler of handlers) {
      handler(envelope);
    }
  });

  return {
    mode: 'SameOrigin',
    send(envelope: WireEnvelope): void {
      if (disposed) {
        throw new Error('SameOrigin transport is disposed');
      }
      const parsed = WireEnvelopeSchema.safeParse(envelope);
      if (!parsed.success) {
        throw new Error('SameOrigin transport send rejected an invalid WireEnvelope');
      }
      const ack = bridge.tryPublish(parsed.data.message, options.token);
      if (!ack.accepted) {
        throw new Error(`SameOrigin transport send failed: ${ack.errorCode}`);
      }
    },
    onReceive(handler: (envelope: WireEnvelope) => void): Unsubscribe {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      stopObserving();
      handlers.clear();
    },
  };
}
