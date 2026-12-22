import { byId } from '../sidebar.mjs';
import { effortLabels } from '../assessment/assessment.mjs';

const largeSelectionChars = 100_000;
const name = mode => mode === 'chat' ? 'Guide' : 'Work';
const other = mode => mode === 'chat' ? 'codex' : 'chat';
const label = a => 'Context from ' + name(a.source) + ' · ' +
  (a.format === 'brief' ? 'Project brief' : 'Original messages');

function sizeLabel(length) {
  return length.toLocaleString('en-AU') + ' characters · roughly ' +
    Math.ceil(length / 4).toLocaleString('en-AU') + ' tokens';
}

export class HandoverView {
  /** @type {Function} */ beginTask = () => {};
  /** @type {Function} */ prepareTask = () => {};
  constructor({ post, switchMode, invalidate, preferences = /** @type {{provider?:string}} */ ({}), persist }) {
    this.post = post;
    this.switchMode = switchMode;
    this.invalidate = invalidate;
    this.links = {};
    this.sequence = 0;
    this.el = byId;
    this.panel = byId('handover');
    this.linked = byId('linked');
    this.format = byId('context-format');
    this.destination = byId('destination');
    this.replace = /** @type {HTMLInputElement} */ (byId('replace-link').querySelector('input'));
    this.brief = byId('brief');
    this.attach = byId('attach-context');
    this.generate = byId('generate-brief');
    this.preferences = preferences;
    this.persist = persist;
    this.provider = byId('brief-provider');
    this.provider.value = preferences.provider ?? 'chatgpt';
    this.modelPicker = byId('brief-model');
    this.effortPicker = byId('brief-effort');
    this.accountModels = [];
    this.provider.onchange = () => {
      this.preferences.provider = this.provider.value;
      persist();
      this.loadModels();
    };
    byId('refresh-brief').onclick = () => this.loadModels();
    this.modelPicker.onchange = () => {
      this.selectModel(this.models[this.modelPicker.selectedIndex]);
      this.saveSettings();
    };
    this.effortPicker.onchange = () => {
      if (this.generating) this.stopGeneration();
      this.saveSettings();
      this.el('handover-error').textContent = '';
      this.update();
    };
    for (const button of this.linked.querySelectorAll('button')) {
      button.onclick = () => {
        this.linked.open = false;
        this.request(button.dataset.link, { linkId: this.links[this.mode]?.id });
      };
    }
    byId('remove-context').onclick = () => this.remove();
    byId('review-context').onclick = () => this.review();
    byId('connect-brief').onclick = () => this.post({ type: 'chatConnect' });
    byId('cancel-handover').onclick = () => this.panel.close();
    this.panel.onclose = () => {
      if (this.panel.open) return;
      if (this.preview) this.request('cancel');
      this.preview = undefined;
      this.generating = undefined;
      this.el('exchanges').replaceChildren();
      this.el('context-preview').replaceChildren();
      this.brief.value = '';
      this.el('comparison').textContent = '';
      this.el('fidelity-result').textContent = '';
      this.el('fidelity').hidden = true;
    };
    this.destination.onchange = () => this.selectDestination();
    this.format.onchange = () => {
      if (this.generating) this.stopGeneration();
      if (this.format.value === 'original') this.update();
      else this.loadModels();
    };
    this.replace.onchange = () => this.update();
    this.template = byId('brief-template');
    this.template.onchange = () => {
      if (this.generating) this.stopGeneration();
      this.update();
    };
    const generate = check => {
      if (!this.model || this.generating) return;
      this.generating = ++this.sequence;
      this.el('handover-error').textContent = '';
      this.request('generate', { ...this.selection(), requestId: this.generating,
        ...(check ? {check:true, brief:this.brief.value} :
          this.format.value === 'structured' ? {template:this.template.value} : {}),
        provider: this.provider.value, modelId: this.model.id, effort: this.effort() });
      this.update();
    };
    this.generate.onclick = () => generate(false);
    byId('check-brief').onclick = () => generate(true);
    this.brief.oninput = () => {
      if (this.generating) this.stopGeneration();
      byId('fidelity-result').textContent = '';
      this.update();
    };
    this.attach.onclick = () => {
      this.attach.disabled = true;
      if (this.preview) {
        const fields = { ...this.selection(), format:this.format.value === 'original' ? 'original' : 'brief', brief:this.brief.value, replace:this.replace.checked };
        this.request('attach', fields);
      } else {
        this.request('edit', { id: this.attachment.id, brief: this.brief.value });
      }
    };
  }

  request(action, fields = {}) {
    this.post({ type: 'handover', mode: this.mode, action, ...fields });
  }

  setAccount({ modelOptions = [], chatModel, appleSupported, ollama }) {
    /** @type {HTMLOptionElement} */ (this.provider.querySelector('[value="chatgpt"]')).disabled = !!ollama;
    if (ollama && this.provider.value === 'chatgpt') this.provider.value = 'ollama';
    /** @type {HTMLOptionElement} */ (this.provider.querySelector('[value="apple"]')).hidden = !appleSupported && this.provider.value !== 'apple';
    this.chatId = chatModel?.id;
    if (JSON.stringify(this.accountModels) === JSON.stringify(modelOptions)) return;
    this.accountModels = modelOptions;
    if (this.preview && this.format.value !== 'original' && this.provider.value === 'chatgpt') this.loadModels();
  }

  loadModels() {
    this.loading = undefined;
    if (this.provider.value === 'chatgpt') {
      this.showModels(this.accountModels);
    } else {
      this.loading = ++this.sequence;
      this.showModels([]);
      this.request('briefModels', { token: this.preview.token, requestId: this.loading, provider: this.provider.value });
    }
  }

  showModels(models) {
    this.models = models;
    this.modelPicker.replaceChildren(...models.map(({ id, name }) => new Option(name, id)));
    const provider = this.provider.value;
    const preferred = this.preferences[provider]?.id ?? (provider === 'chatgpt' ? this.chatId : '');
    this.selectModel(models.find(model => model.id === preferred) ?? models[0]);
  }

  selectModel(model) {
    if (this.generating) this.stopGeneration();
    this.el('handover-error').textContent = '';
    this.model = model;
    this.modelPicker.value = model?.id ?? '';
    const saved = this.preferences[this.provider.value];
    const efforts = model?.efforts ?? [];
    this.effortPicker.replaceChildren(new Option('Model default', ''), ...efforts.map(value => {
      const label = typeof value === 'boolean' ? (value ? 'Thinking on' : 'Thinking off') : effortLabels[value] ?? value;
      return new Option(label, String(value));
    }));
    if (saved && saved.id === model?.id) this.effortPicker.selectedIndex = efforts.indexOf(saved.effort) + 1;
    this.effortPicker.disabled = !efforts.length;
    this.update();
  }

  effort() {
    return this.model?.efforts?.[this.effortPicker.selectedIndex - 1] ?? '';
  }

  saveSettings() {
    this.preferences[this.provider.value] = { id: this.model.id, effort: this.effort() };
    this.persist();
  }

  render(mode, busy, submitting) {
    if (mode !== this.mode) this.linked.open = false;
    this.mode = mode;
    const link = this.links[mode];
    this.linked.hidden = !link;
    if (link) {
      /** @type {HTMLElement} */ (this.linked.querySelector('summary')).textContent = 'Linked to ' + name(other(mode)) +
        (link.updates ? ' · ' + link.updates + ' new' : '');
      this.el('linked-title').textContent = link.title;
      for (const button of this.linked.querySelectorAll('button')) {
        button.disabled = busy || submitting || !!this.pending;
      }
    }
    this.el('attachment').hidden = !this.attachment;
    this.el('remove-context').disabled = this.el('review-context').disabled = submitting;
    if (this.attachment) this.el('review-context').textContent = label(this.attachment);
  }

  get attachment() {
    return this.pending?.source !== this.mode ? this.pending : undefined;
  }

  set attachment(value) {
    this.pending = value;
  }

  turn(item, entry, index, mode) {
    const details = item.querySelector('.turn-context');
    const retry = item.querySelector('.retry-context');
    details.hidden = !entry.attachment;
    retry.hidden = index < 0 || !entry.attachment || !['failed', 'interrupted'].includes(entry.status);
    if (!entry.attachment) return;
    details.querySelector('summary').textContent = label(entry.attachment);
    const body = details.querySelector('p');
    if (body.textContent !== entry.attachment.text) body.textContent = entry.attachment.text;
    retry.onclick = () => {
      if (this.attachment || this.el('draft').value.trim()) {
        return this.notice('Clear your draft and any attached context before retrying.');
      }
      this.request('retry', { index, mode });
    };
  }

  notice(text) {
    this.el('handover-notice').textContent = text;
    this.el('handover-notice').hidden = !text;
  }

  remove() {
    if (!this.attachment) return;
    this.request('cancel');
    this.attachment = undefined;
    this.invalidate();
  }

  show(title, selecting, editable) {
    this.notice('');
    this.el('handover-title').textContent = title;
    this.el('handover-error').textContent = '';
    this.el('handover-selection').hidden = !selecting;
    this.el(selecting ? 'handover-options' : 'handover-edit').append(this.el('handover-brief-editor'));
    this.el('brief-field').hidden = !editable;
    this.el('context-disclosure').textContent = this.preview?.inline
      ? 'Automatic model checks can share selected context before you run.'
      : 'Automatic checks may share context before you send.';
    this.el('context-disclosure').hidden = this.attach.hidden = !editable && !selecting;
    this.el('cancel-handover').textContent = this.attach.hidden ? 'Close' : 'Cancel';
    this.el('context-preview').replaceChildren();
    if (this.preview?.inline) {
      this.el('task-selection').append(this.el('handover-selection'), this.el('handover-error'), this.el('context-disclosure'));
      this.beginTask(this.preview);
      return;
    }
    this.panel.showModal();
    this.panel.scrollTop = 0;
  }

  finishTask() {
    if (!this.preview?.inline) return;
    this.stopGeneration();
    this.preview = undefined;
    this.el('handover-edit').before(this.el('handover-selection'));
    this.el('cancel-handover').parentElement?.before(this.el('context-disclosure'), this.el('handover-error'));
    this.el('exchanges').replaceChildren();
    this.brief.value = '';
    this.el('comparison').textContent = this.el('fidelity-result').textContent = '';
  }

  review(shared) {
    const editable = !shared && this.attachment.format === 'brief';
    this.show(shared ? 'Shared context' : label(this.attachment), false, editable);
    if (editable) {
      this.attach.textContent = 'Save changes';
      this.brief.readOnly = false;
      this.brief.value = this.attachment.text;
      this.update();
      return;
    }
    for (const item of shared ?? [this.attachment]) {
      const heading = document.createElement('h3');
      heading.textContent = 'From ' + name(item.source);
      const text = document.createElement('p');
      text.textContent = item.text;
      this.el('context-preview').append(heading, text);
    }
  }

  start(data) {
    this.preview = data;
    const summary = this.el('return-summary');
    summary.hidden = !data.taskSummary;
    summary.textContent = data.taskSummary ?? '';
    this.destination.replaceChildren(...data.options.map(o => new Option(o.label, o.value)));
    this.format.value = data.retry?.format ?? 'original';
    this.el('handover-options').open = !!(data.guided || data.retry);
    this.attach.textContent = data.inline ? 'Review task' : 'Attach and continue';
    this.show(data.inline ? 'Choose task context' : data.guided ? 'Return to Guide' : 'Continue in ' + name(data.dest), true, true);
    this.selectDestination();
    if (data.inline) return;
    if (this.format.value !== 'original') this.loadModels();
    this.brief.value = data.retry?.format === 'brief' ? data.retry.text : '';
    this.update();
  }

  selectDestination() {
    const { items, options, retry } = this.preview;
    const option = options.find(o => o.value === this.destination.value);
    this.el('replace-link').hidden = !option.replace;
    this.replace.checked = false;
    const selected = this.preview.guided ? items.map(item => item.index)
      : this.preview.taskIndex !== undefined ? [this.preview.taskIndex] : this.preview.inline ? [this.preview.index] : retry?.indices ?? items.filter(e => e.index >= option.position).slice(-8).map(e => e.index);
    this.el('exchanges').replaceChildren(...items.map(item => {
      const row = document.createElement('div');
      row.className = 'exchange';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = item.index;
      box.checked = selected.includes(item.index);
      const details = document.createElement('details');
      if (this.preview.guided) details.open = true;
      const title = document.createElement('summary');
      title.textContent = '[' + (item.index + 1) + '] ' + (item.index < option.position ? 'Earlier · ' : '') + item.text.slice(5, 85).split('\n')[0];
      box.setAttribute('aria-label', 'Include ' + title.textContent);
      const body = document.createElement('p');
      body.textContent = item.text;
      details.append(title, body);
      row.append(box, details);
      box.onchange = () => this.resetBrief();
      return row;
    }));
    this.resetBrief();
  }

  resetBrief() {
    if (this.generating) this.stopGeneration();
    this.el('fidelity-result').textContent = '';
    this.brief.value = '';
    this.el('handover-error').textContent = '';
    this.update();
  }

  stopGeneration() {
    if (this.generating) this.request('cancelBrief');
    this.generating = undefined;
  }

  selection() {
    const indices = Array.from(/** @type {NodeListOf<HTMLInputElement>} */ (this.el('exchanges').querySelectorAll('input:checked')), input => Number(input.value));
    return { token: this.preview.token, destination: this.destination.value, indices };
  }

  update() {
    const validBrief = !!this.brief.value.trim();
    this.el('brief-count').textContent = sizeLabel(this.brief.value.length);
    this.attach.disabled = !validBrief;
    this.el('fidelity').hidden = true;
    if (!this.preview) return;
    const useBrief = this.format.value !== 'original';
    this.el('template-field').hidden = this.format.value !== 'structured';
    const indices = new Set(this.selection().indices);
    const valid = indices.size > 0;
    const info = this.el('selection-count');
    const context = useBrief ? 'Share an editable brief based on' : 'Share original messages from';
    const exchanges = indices.size === 1 ? 'exchange' : 'exchanges';
    this.el('transfer-summary').textContent = valid ? context + ' ' + indices.size + ' ' + exchanges + '.' : '';
    if (this.preview.inline && !useBrief && indices.size === 1 && indices.has(this.preview.index))
      this.el('transfer-summary').textContent = 'Context · Original request';
    const warning = this.el('selection-warning');
    warning.textContent = '';
    if (valid) {
      // Include the two newlines between exchanges without rebuilding the transcript on every edit.
      let length = 2 * (indices.size - 1);
      for (const item of this.preview.items) {
        if (indices.has(item.index)) length += item.text.length;
      }
      info.textContent = indices.size + ' selected · ' + sizeLabel(length);
      if (useBrief && validBrief) {
        const change = Math.round(100 * (1 - this.brief.value.length / length));
        this.el('brief-count').textContent += ' · ' + Math.abs(change) + '% ' + (change >= 0 ? 'shorter' : 'longer') + ' by character count';
        this.el('fidelity').hidden = false;
        this.el('comparison').textContent = this.preview.items.filter(item => indices.has(item.index))
          .map(item => '[' + (item.index + 1) + '] ' + item.text).join('\n\n');
        this.el('check-brief').disabled = !this.model || !!this.generating;
        this.el('check-brief').textContent = this.provider.value === 'chatgpt'
          ? 'Send selection and brief to ChatGPT for fidelity check' : 'Check fidelity locally';
      }
      if (length >= largeSelectionChars) {
        warning.textContent = useBrief
          ? 'This selection may exceed the model’s context window when generating a brief. You can write your own brief.'
          : 'This selection may exceed the model’s context window. Select fewer exchanges or share a brief.';
      }
    } else {
      info.textContent = '';
      warning.textContent = 'Select at least one exchange to share.';
    }
    warning.dataset.invalid = String(!valid);
    this.el('generation').hidden = this.el('brief-field').hidden = !useBrief;
    const cloud = this.provider.value === 'chatgpt';
    const apple = this.provider.value === 'apple';
    this.el('connect-brief').hidden = !cloud || !!this.model;
    this.el('refresh-brief').hidden = cloud || !!this.loading;
    this.el('brief-model-field').hidden = !this.model || apple;
    this.el('brief-effort-field').hidden = !this.model;
    this.generate.hidden = !this.model;
    const infoText = this.el('generation-info');
    if (this.loading) infoText.textContent = 'Checking local models…';
    else if (!this.model) infoText.textContent = cloud ? 'Connect to ChatGPT or choose a local provider.'
      : apple ? 'Apple Foundation Models is unavailable on this Mac.'
      : 'No local models found. Start Ollama and refresh the list.';
    else infoText.textContent = (cloud ? 'Generating sends the selected text to ChatGPT.'
      : 'This model generates the brief locally.') + ' Changing the selected exchanges clears your brief.';
    this.generate.disabled = !valid || !this.model || !!this.generating;
    this.generate.textContent = this.generating ? 'Generating…' : cloud ? 'Generate brief with ChatGPT' : 'Generate brief locally';
    this.brief.readOnly = false;
    this.attach.disabled = !valid || (useBrief && (!validBrief || !!this.generating)) ||
      (!this.el('replace-link').hidden && !this.replace.checked);
    if (this.preview.inline) this.prepareTask(this.attach.disabled ? null : {
      ...this.selection(), format:useBrief ? 'brief' : 'original',
      brief:useBrief ? this.brief.value : '', replace:this.replace.checked,
    });
  }

  receive(data) {
    switch (data.type) {
      case 'handoverState':
        this.links = data;
        if (data.stale) {
          if (this.preview?.inline) {
            this.finishTask();
            this.el('task').close();
          }
          this.attachment = undefined;
          this.preview = undefined;
          this.panel.close();
          this.notice('Conversation changed. Review the context again before sharing.');
          this.invalidate();
        }
        break;
      case 'handoverPreview': this.start(data); break;
      case 'handoverModels':
        if (data.token !== this.preview?.token || data.requestId !== this.loading || data.provider !== this.provider.value) return;
        this.loading = undefined;
        this.showModels(data.models);
        break;
      case 'handoverBrief':
        if (data.token !== this.preview?.token || data.requestId !== this.generating) return;
        this.generating = undefined;
        this.el('handover-error').textContent = data.error ?? '';
        if (data.brief) this.brief.value = data.brief;
        this.el('fidelity-result').textContent = data.findings ?? '';
        this.update();
        break;
      case 'handoverShared': this.review(data.shared); break;
      case 'handoverOpen': this.switchMode(data.mode); break;
      case 'handoverAttached':
        this.preview = undefined;
        this.attachment = data.attachment;
        this.panel.close();
        this.switchMode(data.mode, data.draft);
        break;
      case 'handoverError':
        if (this.panel.open || this.preview?.inline) {
          this.generating = undefined;
          this.el('handover-error').textContent = data.error;
          this.update();
        } else this.notice(data.error);
        break;
    }
  }
}
