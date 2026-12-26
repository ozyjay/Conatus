// Only count new reply text observed in this webview. A restored reply or a
// continuation already has a prefix. Neither is newly generated output.
export class OutputRate {
  changes = [];
  constructor(start, length) {
    this.start = start;
    this.length = length;
  }

  observe(now, length) {
    const added = length - this.length;
    this.length = length;
    if (added > 0) this.changes.push({time:now, tokens:added / 4});
  }

  sample(now) {
    this.changes = this.changes.filter(change => change.time > now - 10000);
    let current = 0, total = 0;
    for (const change of this.changes) {
      total += change.tokens;
      if (change.time > now - 1000) current += change.tokens;
    }
    const elapsed = Math.max(500, now - this.start) / 1000;
    return {time:now, current:current / Math.min(1,elapsed), average:total / Math.min(10,elapsed)};
  }
}

const svg = name => document.createElementNS('http://www.w3.org/2000/svg',name);

function rowFor(name) {
  const row = document.createElement('div');
  row.className = 'rate-row';
  const tooltip = 'Estimated reply speed in tokens per second. The first number covers the last second. The second is the 10-second average.';
  const label = document.createElement('strong');
  label.textContent = name;
  const current = document.createElement('span');
  const average = document.createElement('span');
  current.title = tooltip;
  average.title = tooltip;
  const total = document.createElement('span');
  const chart = svg('svg');
  chart.setAttribute('viewBox','0 0 300 40');
  chart.setAttribute('preserveAspectRatio','none');
  chart.setAttribute('aria-hidden','true');
  const line = svg('polyline'), trend = svg('polyline');
  chart.append(line,trend);
  row.append(label,current,average,total,chart);
  const history = [];

  function draw(sample, graphic, length) {
    total.textContent = '≈' + Math.ceil(length / 4).toLocaleString('en-AU') + ' reply tokens';
    current.textContent = '≈' + sample.current.toFixed(1) + ' tok/s';
    average.textContent = '10s avg ' + sample.average.toFixed(1);
    chart.setAttribute('display',graphic ? 'block' : 'none');
    history.push(sample);
    while (history[0].time < sample.time - 30000) history.shift();
    if (!graphic) return;
    const peak = Math.max(1,...history.map(p => Math.max(p.current,p.average)));
    const points = key => history.map(p =>
      (300 - (sample.time - p.time) / 100).toFixed(1) + ',' + (38 - 36*p[key]/peak).toFixed(1)).join(' ');
    line.setAttribute('points',points('current'));
    trend.setAttribute('points',points('average'));
  }
  return {row,draw};
}

export function liveRates(panel) {
  const streams = new Map();
  let mode = 'off', timer;
  function tick() {
    const now = performance.now();
    for (const {rate,view} of streams.values()) view.draw(rate.sample(now),mode === 'graph',rate.length);
  }
  function observe(name, session) {
    if (mode === 'off') return;
    const entry = session.entries?.at(-1);
    const active = session.busy && entry?.status === 'inProgress';
    const previous = streams.get(name);
    const length = entry?.reply?.length ?? 0;
    if (active && previous && previous.id === entry.id) {
      previous.rate.observe(performance.now(),length);
      return;
    }
    if (previous) {
      previous.view.row.remove();
      streams.delete(name);
    }
    if (active) {
      const view = rowFor(name);
      const rate = new OutputRate(performance.now(),length);
      streams.set(name,{id:entry.id, rate, view});
      view.draw(rate.sample(rate.start),mode === 'graph',rate.length);
      panel.append(view.row);
      if (timer === undefined) timer = window.setInterval(tick,500);
    }
    panel.hidden = streams.size === 0;
    if (panel.hidden && timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  }
  function configure(value, chat, codex) {
    if (value === mode) return;
    if (value === 'off') {
      observe('Guide',{});
      observe('Work',{});
    }
    mode = value;
    if (mode !== 'off') {
      observe('Guide',chat);
      observe('Work',codex);
      if (streams.size) tick();
    }
  }
  return {observe,configure};
}
