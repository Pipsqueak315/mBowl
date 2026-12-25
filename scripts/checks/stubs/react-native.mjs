export const appStateListeners = new Set();
export const AppState = {
  addEventListener(_type, fn) {
    appStateListeners.add(fn);
    return { remove: () => appStateListeners.delete(fn) };
  },
};
// Alerts shown, newest last. (No buttons are pressed.)
export const alerts = [];
export const Alert = { alert: (title, message) => { alerts.push({ title, message }); } };
