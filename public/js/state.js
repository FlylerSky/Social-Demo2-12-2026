// Trạng thái dùng chung + bus sự kiện rất nhỏ.
export const state = { me: null, counters: { notifications: 0, messages: 0 }, online: true };

const handlers = new Map();
export function on(ev, fn) {
  if (!handlers.has(ev)) handlers.set(ev, new Set());
  handlers.get(ev).add(fn);
  return () => handlers.get(ev).delete(fn);
}
export function emit(ev, data) { for (const fn of [...(handlers.get(ev) || [])]) { try { fn(data); } catch (e) { console.error(e); } } }

export function setCounters(c) {
  Object.assign(state.counters, c);
  emit('counters', state.counters);
}
