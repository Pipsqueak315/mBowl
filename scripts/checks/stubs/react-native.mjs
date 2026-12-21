export const appStateListeners = new Set();
export const AppState = {
  addEventListener(_type, fn) {
    appStateListeners.add(fn);
    return { remove: () => appStateListeners.delete(fn) };
  },
};
