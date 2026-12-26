const { randomUUID } = require('node:crypto');

function createWorkRequestView(post, reveal) {
  let pending;

  function sync() {
    post({type:'workRequest', request:pending?.request ?? null});
  }

  function present(request, signal) {
    if (signal.aborted || pending) return Promise.resolve();
    return new Promise(resolve => {
      function finish(response) {
        signal.removeEventListener('abort', abort);
        pending = undefined;
        resolve(response);
        sync();
      }
      const abort = () => finish(undefined);
      const id = randomUUID();
      pending = {request:{...request, id}, finish};
      signal.addEventListener('abort', abort, {once:true});
      sync();
      void Promise.resolve().then(() => {
        if (pending?.request.id === id) return reveal();
      }).catch(() => {});
    });
  }

  function respond({id, response}) {
    if (pending?.request.id === id) pending?.finish(response);
  }

  return {sync,present,respond};
}

module.exports = {createWorkRequestView};
