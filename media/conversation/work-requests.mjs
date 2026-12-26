import { byId } from '../sidebar.mjs';

export function bindWorkRequests(post) {
  const card = byId('work-request');
  const title = byId('work-request-title');
  const content = byId('work-request-content');
  const actions = byId('work-request-actions');
  const status = byId('work-request-status');
  let current;
  let submitting = false;

  function respond(response) {
    if (!current || submitting) return;
    submitting = true;
    for (const control of card.querySelectorAll('button, input, textarea')) control.setAttribute('disabled', '');
    post({type:'workRequestResponse', id:current.id, response});
  }

  function button(label, action, primary = false, parent = actions) {
    const control = document.createElement('button');
    control.type = action ? 'button' : 'submit';
    control.textContent = label;
    control.classList.toggle('work-request-primary', primary);
    if (action) control.onclick = action;
    parent.append(control);
    return control;
  }

  function textField(question) {
    if (!question.secret) {
      const field = document.createElement('textarea');
      field.rows = 2;
      return field;
    }
    const field = document.createElement('input');
    field.type = 'password';
    field.autocomplete = 'off';
    return field;
  }

  function renderQuestion(question, index) {
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');
    if (question.header && question.header !== question.question) {
      const header = document.createElement('span');
      header.className = 'work-question-header';
      header.textContent = question.header;
      legend.append(header);
    }
    legend.append(document.createTextNode(question.question));
    group.append(legend);
    content.append(group);
    const field = textField(question);
    field.setAttribute('aria-label', question.question);
    if (!question.options.length) {
      group.append(field);
      return () => field.value;
    }
    const options = [...question.options, ...(question.other ? [{label:'Other…', custom:true}] : [])];
    let selected;
    for (const option of options) {
      const label = document.createElement('label');
      label.className = 'work-question-option';
      const choice = document.createElement('input');
      choice.type = 'radio';
      choice.name = 'work-question-' + index;
      choice.required = true;
      const text = document.createElement('span');
      const name = document.createElement('strong');
      name.textContent = option.label;
      text.append(name);
      if (option.description) {
        const description = document.createElement('span');
        description.className = 'work-question-description';
        description.textContent = option.description;
        text.append(description);
      }
      choice.onchange = () => {
        selected = option;
        field.hidden = field.disabled = !option.custom;
      };
      label.append(choice, text);
      group.append(label);
    }
    if (question.other) {
      field.hidden = field.disabled = true;
      group.append(field);
    }
    return () => selected?.custom ? field.value : selected?.label;
  }

  function render(request) {
    if (request?.id === current?.id) return;
    current = request;
    submitting = false;
    card.hidden = !request;
    content.replaceChildren();
    actions.replaceChildren();
    card.onsubmit = null;
    status.textContent = title.textContent = request?.title ?? '';
    if (!request) return;
    content.scrollTop = 0;
    if (request.kind === 'question') {
      const answers = request.questions.map(renderQuestion);
      button('Cancel', () => respond(null));
      button(answers.length === 1 ? 'Send answer' : 'Send answers', null, true);
      card.onsubmit = event => {
        event.preventDefault();
        const values = answers.map(answer => answer());
        if (values.every(value => typeof value === 'string')) respond({answers:values});
      };
      return;
    }
    for (const section of request.sections) {
      const block = document.createElement('div');
      const label = document.createElement('h3');
      const text = document.createElement(section.code ? 'pre' : 'p');
      label.textContent = section.label;
      text.textContent = section.text;
      block.append(label, text);
      content.append(block);
    }
    if (!request.options.some(option => option.decision === 'decline')) button('Cancel', () => respond(null));
    for (const option of request.options.filter(option => !option.advanced)) {
      const control = button(option.label, () => respond({decision:option.decision}), option.decision === 'accept');
      if (option.detail) control.title = option.detail;
    }
    const advanced = request.options.filter(option => option.advanced);
    if (advanced.length) {
      const disclosure = document.createElement('details');
      disclosure.className = 'work-request-more';
      disclosure.open = !request.options.some(option => option.decision === 'accept');
      const summary = document.createElement('summary');
      summary.textContent = 'More approval options';
      disclosure.append(summary);
      for (const option of advanced) {
        const group = document.createElement('div');
        const scope = document.createElement('p');
        scope.textContent = option.detail;
        group.append(scope);
        if (option.rule) {
          const rule = document.createElement('pre');
          rule.textContent = option.rule;
          group.append(rule);
        }
        button(option.label, () => respond({decision:option.decision}), false, group);
        disclosure.append(group);
      }
      content.append(disclosure);
    }
  }

  card.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    respond(null);
  });
  window.addEventListener('message', ({data}) => {
    if (data?.type === 'workRequest') render(data.request);
  });
  post({type:'workRequestSync'});
}
