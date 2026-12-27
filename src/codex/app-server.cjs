const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

class AppServer {
  /**
   * @param {string} executable
   * @param {string} cwd
   * @param {{onNotification:Function, onRequest:Function, onClose:Function, ollama?:string}} handlers
   */
  constructor(executable, cwd, { onNotification, onRequest, onClose, ollama }) {
    this.incoming = new Set();
    this.pending = new Map();
    this.nextId = 0;
    this.closed = false;
    const args = ['app-server', '--listen', 'stdio://'];
    if (ollama) {
      for (const setting of [
        'model_provider="conatus_ollama"',
        'model=' + JSON.stringify(ollama),
        'model_providers.conatus_ollama={name="Conatus Ollama",base_url="http://127.0.0.1:11434/v1",wire_api="responses",requires_openai_auth=false}',
        'web_search="disabled"',
      ]) args.push('-c', setting);
    }
    this.child = spawn(executable, args, {
      cwd,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const lines = createInterface({ input: this.child.stdout });
    lines.on('line', line => {
      if (this.closed) return;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        this.close(new Error('Codex App Server returned invalid JSON.'));
        return;
      }
      if (!message || typeof message !== 'object' || Array.isArray(message)) {
        this.close(Error('Malformed App Server message.'));
        return;
      }
      if (typeof message.method === 'string') {
        if (message.id === undefined) {
          onNotification(message.method, message.params);
        } else {
          if (!['string','number'].includes(typeof message.id) || this.incoming.has(message.id)) return;
          this.incoming.add(message.id);
          void this.handleRequest(message, onRequest).finally(() => this.incoming.delete(message.id));
        }
        return;
      }
      if (!('result' in message) && typeof message.error?.message !== 'string') {
        this.close(Error('Invalid Codex response envelope.'));
        return;
      }
      this.pending.get(message.id)?.(message);
    });
    this.child.on('error', error => this.close(error));
    this.child.stdin.on('error', error => this.close(error));
    this.child.on('close', code => this.close(new Error(`Codex App Server exited (${code ?? 'signal'}).`)));
    this.onClose = onClose;
  }

  async initialise(version) {
    const hello = await this.request('initialize', {
      clientInfo: { name: 'conatus', title: 'Conatus', version },
      capabilities: { experimentalApi: true },
    });
    if (typeof hello?.userAgent !== 'string') throw Error('Incompatible Codex handshake.');
    this.write({ method: 'initialized' });
  }

  request(method, params) {
    if (this.closed) return Promise.reject(new Error('Codex App Server is disconnected.'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        // Optional metadata requests must never disconnect a live turn.
        if (['account/rateLimits/read', 'thread/name/set', 'collaborationMode/list', 'thread/goal/get'].includes(method)) {
          this.pending.delete(id);
          reject(Error('Codex metadata request timed out: ' + method));
          return;
        }
        this.close(new Error(`Codex App Server timed out during ${method}.`));
      }, 30000);
      this.pending.set(id, message => {
        clearTimeout(timeout);
        this.pending.delete(id);
        if (message.error) reject(Object.assign(new Error(message.error.message), { rejected: !this.closed, code:message.error.code }));
        else resolve(message.result);
      });
      this.write({ id, method, params });
    });
  }

  async handleRequest({ id, method, params }, onRequest) {
    try {
      const result = await onRequest(method, params, id);
      this.write(result === undefined
        ? { id, error: { code: -32601, message: 'Request unsupported by Conatus.' } }
        : { id, result });
    } catch {
      this.write({ id, error: { code: -32603, message: 'Could not complete the Conatus request.' } });
    }
  }

  write(message) {
    if (!this.closed) this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  close(error = new Error('Codex App Server disconnected.')) {
    if (this.closed) return;
    this.closed = true;
    this.child.kill();
    for (const settle of this.pending.values()) settle({ error });
    this.onClose(error);
  }
}

module.exports = { AppServer };
