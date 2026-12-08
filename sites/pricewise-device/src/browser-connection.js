const gateway = 'https://pricewise-device.yueeen.chatgpt.site';
let frameConnection;
let useFrame = false;

function openFrame() {
  if (frameConnection) return frameConnection;
  frameConnection = new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.title = 'Pricewise connection';
    frame.referrerPolicy = 'no-referrer';
    frame.src = gateway + '/browser-connection.html';
    const timeout = setTimeout(() => {
      window.removeEventListener('message', ready);
      frame.remove();
      frameConnection = undefined;
      reject(new TypeError('Pricewise connection unavailable'));
    }, 8000);

    function ready(event) {
      if (event.origin !== gateway || event.source !== frame.contentWindow || event.data?.type !== 'pricewise-ready') return;
      clearTimeout(timeout);
      window.removeEventListener('message', ready);
      resolve(frame.contentWindow);
    }

    window.addEventListener('message', ready);
    document.body.append(frame);
  });
  return frameConnection;
}

async function requestThroughFrame(envelope) {
  const frame = await openFrame();
  const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      window.removeEventListener('message', receive);
      reject(new TypeError('Pricewise connection timed out'));
    }, 20000);

    function receive(event) {
      if (event.origin !== gateway || event.source !== frame || event.data?.type !== 'pricewise-response' || event.data.id !== id) return;
      clearTimeout(timeout);
      window.removeEventListener('message', receive);
      if (!event.data.status) {
        reject(new TypeError('Pricewise connection unavailable'));
        return;
      }
      resolve(new Response(event.data.body || null, { status: event.data.status }));
    }

    window.addEventListener('message', receive);
    frame.postMessage({ type: 'pricewise-request', id, envelope }, gateway);
  });
}

export async function requestFromGitHub(envelope) {
  if (useFrame) return requestThroughFrame(envelope);
  try {
    const response = await fetch(gateway + '/api/browser', {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(envelope),
    });
    if (!response.headers.get('Content-Type')?.includes('application/json')) throw new TypeError();
    return response;
  } catch (error) {
    // A lost response makes the result of a write ambiguous. Only retry reads and idempotent pairing.
    if (envelope.method !== 'GET' && envelope.path !== '/api/pair') throw error;
    const response = await requestThroughFrame(envelope);
    useFrame = true;
    return response;
  }
}
