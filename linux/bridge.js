// Installed before the local document starts. Hold messages until Qt is connected.
(() => {
  if (location.href !== 'razberi://app/index.html') return;
  const host = window.razberiLinux = new EventTarget();
  const pending = [];
  host.postMessage = message => pending.push(message);
  host.startup = false;
  new QWebChannel(qt.webChannelTransport, channel => {
    const bridge = channel.objects.host;
    bridge.message.connect(data => host.dispatchEvent(new MessageEvent('message', {data})));
    host.postMessage = message => bridge.receive(message);
    pending.forEach(host.postMessage);
  });
})();
