import { byId as el } from '../sidebar.mjs';
import { effortLabels } from '../assessment/assessment.mjs';
const number = value => value?.toLocaleString('en-AU') ?? 'Unavailable';
const duration = ms => ms < 1000 ? ms + ' ms' : (ms/1000).toFixed(1) + ' s';
const countBy = values => {
  const groups = new Map();
  for (const key of values.filter(Boolean)) groups.set(key, (groups.get(key) ?? 0)+1);
  return Array.from(groups, ([key,n]) => key + ' × ' + n).join(', ') || 'None';
};

export function totals(rows) {
  const measured = rows.filter(r => Number.isSafeInteger(r.total));
  return {
    tokens:measured.length ? measured.reduce((n,r) => n+r.total,0) : undefined,
    partial:measured.length > 0 && measured.length < rows.length,
    elapsed:rows.length ? Math.max(...rows.map(r => r.end))-Math.min(...rows.map(r => r.start)) : 0,
  };
}

const names = {chat:'Guide', codex:'Work', check:'Effort Check', brief:'Brief', fidelity:'Fidelity check'};
const day = time => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
};

export function periodRows(data, period, now = Date.now()) {
  if (period === 'session') return data.rows.filter(row => row.session === data.session);
  const start = day(now);
  start.setDate(start.getDate() - Number(period) + 1);
  return data.rows.filter(row => (data.persist || row.session === data.session) &&
    row.end >= start.getTime() && row.end <= now);
}

// Use local calendar boundaries so daylight saving changes don't move activity into another day.
function trend(rows, period, parent) {
  const today = day(Date.now());
  const first = period === 'session' ? day(Math.min(...rows.map(r => r.end))) : day(today);
  if (period !== 'session') first.setDate(first.getDate() - Number(period) + 1);
  const hourly = first.getTime() === today.getTime();
  const bins = new Map();
  for (const date = new Date(first); date <= today; date.setDate(date.getDate()+1)) {
    if (hourly) {
      for (let hour = 0; hour < 24; hour++) bins.set(hour, []);
    } else bins.set(date.getTime(), []);
  }
  for (const row of rows) bins.get(hourly ? new Date(row.end).getHours() : day(row.end).getTime())?.push(row);
  const points = Array.from(bins, ([key,items]) => ({
    label: hourly ? String(key).padStart(2,'0') + ':00' : new Date(key).toLocaleDateString('en-AU',{day:'numeric',month:'short'}),
    ...totals(items), empty:!items.length,
  }));
  const peak = Math.max(...points.map(point => point.tokens ?? 0));
  if (!peak) return;
  const title = hourly ? 'Tokens by hour' : 'Tokens by day';
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 ' + points.length*10 + ' 50');
  svg.setAttribute('preserveAspectRatio','none');
  svg.setAttribute('role','img');
  const labels = points.map((point,i) => {
    const value = point.empty ? 'No activity' : number(point.tokens) + (point.partial ? ' (partial)' : '');
    const label = point.label + ' · ' + value;
    const bar = document.createElementNS(svg.namespaceURI,'rect');
    const height = point.tokens ? Math.max(1,48*point.tokens/peak) : 0;
    bar.setAttribute('x', String(i*10+1));
    bar.setAttribute('y', String(50-height));
    bar.setAttribute('width','8');
    bar.setAttribute('height',String(height));
    const tooltip = document.createElementNS(svg.namespaceURI,'title');
    tooltip.textContent = label;
    bar.append(tooltip);
    svg.append(bar);
    return point.empty ? '' : label;
  });
  svg.setAttribute('aria-label', [title,...labels.filter(Boolean)].join(', '));
  const caption = add('div','',parent,'usage-pair');
  add('strong',title,caption);
  add('span','Peak ' + number(peak),caption);
  parent.append(svg);
  const axis = add('div','',parent,'usage-pair');
  add('small',points[0].label,axis);
  add('small',points[points.length-1].label,axis);
}

function add(tag,text,parent,className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

export function weeklyChange(rows) {
  const first = rows[0], last = rows.at(-1);
  const a = first.weekly, b = last.weekly;
  if (first.kind !== 'codex' || last.kind !== 'chat' || !a || !b) return 'Weekly change unavailable';
  if (a.reset !== b.reset || a.reset * 1000 <= last.end || b.used < a.used)
    return 'Weekly readings not comparable';
  const delta = Number((b.used - a.used).toFixed(2));
  return a.used + '% → ' + b.used + '% (+' + delta + ' pp)';
}

function planUsage(group,item,opened) {
  const rows = group.filter(r => r.step);
  if (!rows.length) return;
  const details = add('details','',item);
  details.id = 'plan-' + rows[0].id;
  details.open = opened.has(details.id);
  const label = rows.at(-1).planComplete ? 'Completed plan' : 'Plan';
  add('summary',label + ' · ' + weeklyChange(rows),details);
  add('p','Weekly account usage across all sessions. Changes are in percentage points for the visible records only.',details);
  for (const step of new Set(rows.map(r => r.step))) {
    const runs = rows.filter(r => r.step === step);
    const {tokens,partial} = totals(runs);
    add('p','M' + step + ' · ' + weeklyChange(runs) + ' · Tokens ' + number(tokens) +
      (partial ? ' (partial)' : ''),details);
  }
}

function overview(rows, period, content) {
  const requests = rows.filter(r => ['chat','codex'].includes(r.kind));
  const tasks = requests.filter(r => r.kind === 'codex');
  const checks = rows.filter(r => r.kind === 'check');
  const {tokens,partial} = totals(rows);
  const card = add('section','',content,'usage-card');
  add('h2','Reported tokens' + (partial ? ' · partial' : ''),card);
  add('strong',number(tokens),card,'token-total');
  const counts = add('div','',card,'usage-pair');
  for (const [label,value] of [['Requests',requests.length],['Work tasks',tasks.length],['Checks',checks.length]]) {
    const field = add('div','',counts);
    add('strong',number(value),field);
    add('small',label,field);
  }
  const measured = rows.filter(r => Number.isSafeInteger(r.total)).length;
  if (measured < rows.length) add('small','Token counts available for ' + measured + ' of ' + rows.length + ' records.',card);
  if (tokens) trend(rows,period,card);
  const split = add('section','',content);
  add('h2','Token breakdown',split);
  for (const [kind,name] of Object.entries(names)) {
    const group = rows.filter(r => r.kind === kind);
    if (!group.length) continue;
    const stats = totals(group);
    const line = add('div','',split,'usage-pair');
    add('span',name + ' · ' + number(group.length),line);
    const share = tokens && stats.tokens !== undefined
      ? ' · ' + (100*stats.tokens/tokens).toLocaleString('en-AU',{maximumFractionDigits:1}) + '%' : '';
    add('strong',number(stats.tokens) + (stats.partial ? ' (partial)' : '') + share,line);
    if (tokens && stats.tokens !== undefined) {
      const meter = add('meter','',split);
      meter.setAttribute('aria-label',name + ' tokens');
      meter.max = tokens;
      meter.value = stats.tokens;
    }
  }
  if (requests.length) {
    const effort = add('section','',content);
    add('h2','Thinking effort',effort);
    for (const kind of ['chat','codex']) {
      const group = requests.filter(r => r.kind === kind);
      if (group.length) add('p',names[kind] + ' · ' + countBy(group.map(r => effortLabels[r.effort] ?? 'Default')),effort);
    }
  }
  if (checks.length || requests.some(r => r.recommendation)) {
    const info = add('section','',content);
    add('h2','Effort Check',info);
    if (checks.length) add('p',countBy(checks.map(r => r.provider)) + ' · ' +
      duration(checks.reduce((n,r) => n+r.end-r.start,0)) + ' combined',info);
    add('p',checks.filter(r => r.recommendation).length + ' suggestions · ' +
      requests.filter(r => r.applied).length + ' applied at send · ' +
      requests.filter(r => r.recommendation && (r.recommendation !== r.effort ||
        (r.recommendedModel && r.recommendedModel !== r.model))).length + ' different selections',info);
  }
  if (tasks.length) {
    const work = add('section','',content);
    add('h2','Work outcomes',work);
    add('p',countBy(tasks.map(r => r.status)),work);
    add('p','Acceptance · ' + countBy(tasks.map(r => r.rating ?? 'unknown')),work);
    add('small','Rate acceptance in Work tasks.',work);
  }
}

export function usagePanel(post) {
  const settings = el('usage'), report = el('report'), retain = el('retain'), period = el('period');
  const dashboard = el('dashboard'), content = el('measurements'), conversation = el('conversation');
  const send = (action, fields = {}) => post({type:'usage',action,...fields});
  const pageSize = 50;
  let data, scrollTop = 0, subscribed = false, limit = pageSize;
  function subscribe() {
    const active = settings.open || !dashboard.hidden;
    if (subscribed === active) return;
    subscribed = active;
    send(active ? 'sync' : 'close');
    if (!active) {
      data = undefined;
      content.replaceChildren();
      limit = pageSize;
    }
  }
  settings.ontoggle = subscribe;
  retain.onchange = () => send('retain',{enabled:retain.checked});
  el('clear-usage').onclick = () => send('clear');
  report.onchange = period.onchange = () => {
    limit = pageSize;
    dashboard.scrollTop = 0;
    render();
  };
  function show(visible) {
    if (visible === !dashboard.hidden) return;
    if (visible) {
      scrollTop = conversation.scrollHeight - conversation.scrollTop - conversation.clientHeight <= 2
        ? Infinity : conversation.scrollTop;
    }
    const rates = el('live-rates');
    if (visible) el('running').after(rates);
    else el('handover-notice').before(rates);
    const usageButton = el('show-usage');
    const restoreFocus = document.activeElement === usageButton;
    if (visible) document.querySelector('.header')?.prepend(usageButton);
    else document.querySelector('#composer .mode')?.after(usageButton);
    dashboard.hidden = !visible;
    el('workspace').hidden = visible;
    usageButton.setAttribute('aria-pressed',String(visible));
    if (restoreFocus) usageButton.focus();
    if (!visible) conversation.scrollTop = Math.min(scrollTop,conversation.scrollHeight);
    subscribe();
    if (visible) render();
  }
  function activity(guide,work) {
    const running = el('running');
    const text = [guide && 'Guide active',work && 'Work running'].filter(Boolean).join(' · ');
    if (running.textContent !== text) running.textContent = text;
    running.hidden = !text;
  }
  function summary(rows) {
    const {tokens,partial,elapsed} = totals(rows);
    return duration(elapsed) + ' · Reported tokens ' + number(tokens) + (partial ? ' (partial coverage)' : '');
  }
  function render() {
    if (dashboard.hidden) return;
    if (!data) {
      content.textContent = 'Loading usage…';
      el('overall-tokens').textContent = el('coverage').textContent = '';
      return;
    }
    const overall = totals(data.rows);
    el('overall-tokens').textContent = 'Overall tokens · ' + number(overall.tokens) +
      (overall.partial ? ' (partial)' : '') + (data.persist ? ' · All retained records' : ' · This session');
    el('coverage').textContent = data.persist ? 'Local workspace · Up to 30 days or 2,000 records'
      : 'Session only · Turn on local history in Usage settings to save future sessions.';
    const rows = periodRows(data,period.value);
    const opened = new Set(Array.from(content.querySelectorAll('details[open]'),item => item.id));
    const focused = document.activeElement?.closest('#measurements details')?.id;
    const control = document.activeElement?.localName === 'select' ? 'select' : 'summary';
    content.replaceChildren();
    if (!rows.length) {
      add('p','No activity in this period. Usage appears when a request or check finishes.',content);
      return;
    }
    if (report.value === 'overview') return overview(rows,period.value,content);
    let count;
    if (report.value === 'workflows') {
      const requests = rows.filter(r => ['chat','codex'].includes(r.kind));
      const checks = rows.filter(r => r.kind === 'check');
      const groups = new Map();
      for (const row of requests) {
        if (!groups.has(row.workflow)) groups.set(row.workflow,[]);
        groups.get(row.workflow).push(row);
      }
      const linked = [...groups.values()].filter(group => group.length > 1 || group[0].step).reverse();
      count = linked.length;
      for (const group of linked.slice(0,limit)) {
        const item = add('section','',content);
        add('strong',new Date(group[0].start).toLocaleString('en-AU'),item);
        add('p',group.length + ' linked requests · ' + group.filter(r => r.correction).length + ' corrections',item);
        const linkedChecks = checks.filter(r => r.workflow === group[0].workflow);
        const work = group.filter(r => r.kind === 'codex');
        add('p',group.filter(r => r.automatic).length + ' automatic reviews · ' +
          group.filter(r => r.fallback).length + ' fallbacks · ' + linkedChecks.length + ' checks',item);
        add('p',summary([...group,...linkedChecks]) + ' · Acceptance ' + countBy(work.map(r => r.rating ?? 'unknown')),item);
        planUsage(group,item,opened);
        add('p','Work · ' + countBy(work.map(r => r.status)),item);
      }
    } else {
      const history = report.value === 'tasks' ? rows.filter(r => r.kind === 'codex') : rows;
      count = history.length;
      for (const row of history.slice(-limit).reverse()) {
        const item = add('details','',content);
        item.id = 'request-' + row.id;
        item.open = opened.has(item.id);
        add('summary',[row.automatic ? (row.kind === 'check' ? 'Review check' : 'Automatic review') : names[row.kind],row.fallback && 'Fallback effort',row.status,new Date(row.start).toLocaleString('en-AU')].filter(Boolean).join(' · '),item);
        const suggestion = [row.recommendedModel, row.recommendation].filter(Boolean).join(' · ');
        add('p',[row.provider,row.model,row.effort,suggestion && 'Suggested ' + suggestion].filter(Boolean).join(' · '),item);
        add('p',summary([row]) + (row.recovered ? ' · Time to disconnect only' : ''),item);
        if (row.depth) add('p',(row.localReview ? 'Local' : 'Guide') + ' · ' + row.depth + ' review',item);
        if (row.assessment) add('p','Effort Check · ' + row.assessment.provider + ' · ' + duration(row.assessment.elapsed),item);
        add('p',['input','cached','output','reasoning'].map(k => k + ' ' + number(row[k])).join(' · '),item);
        if (row.responses?.length) {
          const responses = add('details','',item);
          responses.id = 'responses-' + row.id;
          responses.open = opened.has(responses.id);
          add('summary',row.responses.length + ' provider responses',responses);
          row.responses.forEach((r,i)=>add('p',(i+1) + ' · Uncached input ' +
            number(r.input >= r.cached ? r.input-r.cached : undefined) + ' · Output ' + number(r.output),responses));
        }
        if (row.chars) add('p','Estimated handover · ~' + Math.ceil(row.chars/4) + ' tokens',item);
        if (row.kind === 'codex') {
          if (row.allocationReason) add('p','Work effort ' + row.allocationReason,item);
          if (row.verification) add('p','Verification evidence · ' + row.verification,item);
          add('p',number(row.changes) + ' file activity groups · ' + number(row.commands) + ' commands · ' + number(row.failures) + ' failed',item);
          const label = add('label','Acceptance criteria ',item);
          const select = add('select','',label);
          for (const value of ['unknown','met','unmet']) select.add(new Option(value,value));
          select.value = row.rating ?? 'unknown';
          select.onchange = () => send('rate',{id:row.id,rating:select.value});
        }
      }
    }
    if (focused) document.getElementById(focused)?.querySelector(control)?.focus({preventScroll:true});
    if (count > limit) {
      const more = add('button','Show more · ' + number(count-limit) + ' remaining',content);
      more.onclick = () => {
        const previous = limit;
        limit += pageSize;
        render();
        const next = content.children[previous];
        if (next) {
          const target = /** @type {HTMLElement} */ (next.querySelector('summary') ?? next);
          target.tabIndex = target.localName === 'summary' ? 0 : -1;
          target.focus();
        }
      };
    }
    if (!content.childElementCount) add('p','No matching activity yet.',content);
  }
  return {
    show, activity, get visible() { return !dashboard.hidden; },
    receive(state) {
      if (!subscribed) return;
      data = state;
      retain.checked = state.persist;
      render();
    },
  };
}
