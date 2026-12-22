import type { Unsubscribe } from '../core/bus.js';
import type { MessageTransport, TransportMode, WireEnvelope } from './transport.js';

export interface CreateSwitchableTransportOptions {
  readonly factories: Readonly<Record<TransportMode, () => MessageTransport>>;
  readonly initialMode: TransportMode;
}

export interface SwitchableTransport extends MessageTransport {
  switchTo(mode: TransportMode): Promise<void>;
}

export function createSwitchableTransport(
  options: CreateSwitchableTransportOptions,
): SwitchableTransport {
  let mode: TransportMode = options.initialMode;
  let active: MessageTransport | undefined = options.factories[options.initialMode]();
  let stopInner: Unsubscribe | undefined;
  let paused = false;
  let disposed = false;
  let flushing = false;
  let switchChain: Promise<void> = Promise.resolve();
  const outbox: WireEnvelope[] = [];
  const handlers = new Set<(envelope: WireEnvelope) => void>();

  function disposedError(): Error {
    return new Error('Switchable transport is disposed');
  }

  function forward(envelope: WireEnvelope): void {
    if (disposed) {
      return;
    }
    for (const handler of handlers) {
      handler(envelope);
    }
  }

  function bind(transport: MessageTransport): void {
    stopInner = transport.onReceive(forward);
  }

  function unbindAndDisposeActive(): void {
    if (stopInner) {
      stopInner();
      stopInner = undefined;
    }
    if (active) {
      active.dispose();
      active = undefined;
    }
  }

  function flushOutbox(): void {
    if (!active || flushing) {
      return;
    }
    flushing = true;
    try {
      while (outbox.length > 0) {
        const next = outbox[0];
        if (next === undefined) {
          return;
        }
        active.send(next);
        outbox.shift();
      }
    } finally {
      flushing = false;
    }
  }

  async function runSwitch(nextMode: TransportMode): Promise<void> {
    if (disposed) {
      throw disposedError();
    }
    if (nextMode === mode && active !== undefined) {
      try {
        flushOutbox();
      } finally {
        paused = false;
      }
      return;
    }
    paused = true;
    await Promise.resolve();
    if (disposed) {
      paused = false;
      throw disposedError();
    }
    try {
      const created = options.factories[nextMode]();
      if (disposed) {
        created.dispose();
        paused = false;
        throw disposedError();
      }
      unbindAndDisposeActive();
      active = created;
      mode = nextMode;
      bind(created);
      paused = false;
      flushOutbox();
    } catch (error: unknown) {
      paused = false;
      if (active !== undefined) {
        flushOutbox();
      }
      throw error;
    }
  }

  if (active) {
    bind(active);
  }

  return {
    get mode(): TransportMode {
      return mode;
    },
    send(envelope: WireEnvelope): void {
      if (disposed) {
        throw disposedError();
      }
      if (paused || flushing || active === undefined) {
        outbox.push(envelope);
        return;
      }
      if (outbox.length > 0) {
        outbox.push(envelope);
        flushOutbox();
        return;
      }
      active.send(envelope);
    },
    onReceive(handler: (envelope: WireEnvelope) => void): Unsubscribe {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
    switchTo(nextMode: TransportMode): Promise<void> {
      if (disposed) {
        return Promise.reject(disposedError());
      }
      if (!(nextMode === mode && active !== undefined && outbox.length === 0)) {
        paused = true;
      }
      const pending = switchChain.then(
        () => runSwitch(nextMode),
        () => runSwitch(nextMode),
      );
      switchChain = pending.then(
        () => undefined,
        () => undefined,
      );
      return pending;
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      paused = false;
      unbindAndDisposeActive();
      handlers.clear();
      outbox.length = 0;
    },
  };
}
