import 'server-only';

type Listener = () => void;
const state = globalThis as typeof globalThis & {
  printbridgeRequestUpdates?: { listeners: Map<string, Set<Listener>>; total: number };
};
const subscriptions = state.printbridgeRequestUpdates ??= { listeners: new Map<string, Set<Listener>>(), total: 0 };

export function subscribeToRequest(id: string, listener: Listener) {
  if (subscriptions.total >= 100) return null;
  const channel = subscriptions.listeners.get(id) ?? new Set<Listener>();
  if (channel.size >= 10) return null;
  channel.add(listener);
  subscriptions.listeners.set(id, channel);
  subscriptions.total++;
  return () => {
    if (!channel.delete(listener)) return;
    subscriptions.total--;
    if (!channel.size) subscriptions.listeners.delete(id);
  };
}

export function announceRequest(id: string) {
  subscriptions.listeners.get(id)?.forEach((listener) => listener());
}
