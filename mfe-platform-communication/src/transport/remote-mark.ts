import type { MessageBase } from '../contracts/message-base.js';

const remoteMessages = new WeakSet<MessageBase>();

export function markRemote(message: MessageBase): MessageBase {
  remoteMessages.add(message);
  return message;
}

export function isRemoteMessage(message: MessageBase): boolean {
  return remoteMessages.has(message);
}
