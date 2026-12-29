export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  // The service worker only handles offline navigation and notifications.
  // Updating it never reloads a player in the middle of a match.
  void navigator.serviceWorker.register('/service-worker.js')
    .catch(error => console.error('Service Worker registration failed:', error));
}

export function unregisterServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready
      .then((registration) => {
        registration.unregister();
      })
      .catch((error) => {
        console.error('Service Worker unregistration failed:', error);
      });
  }
}
