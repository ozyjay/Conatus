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
const formatCount = count => count?.toLocaleString('en-AU') ?? '—';
const graphWindow = 30000;
const completionHold = 10000;
const tracks = [
  {fields:['input','cached'], top:4, bottom:27},
  {fields:['output','reasoning','reply'], top:36, bottom:59},
];

function rowFor(name) {
  const row = document.createElement('div');
  row.className = 'rate-row';
  const work = name === 'Work';
  const tooltip = 'Estimated reply speed in tokens per second. The first number covers the last second. The second is the 10-second average.';
  const label = document.createElement('strong');
  label.textContent = name;
  const status = document.createElement('span');
  status.className = 'rate-status';
  const counts = document.createElement('div');
  counts.className = 'rate-counts';
  const reported = document.createElement('span');
  const input = document.createElement('span');
  input.className = 'rate-input';
  input.title = 'Reported input tokens, including cached input.';
  const output = document.createElement('span');
  output.className = 'rate-output';
  output.title = 'Reported output tokens, including reasoning.';
  counts.append(reported,input,output);
  const current = document.createElement('span');
  const average = document.createElement('span');
  current.title = tooltip;
  average.title = tooltip;
  const reply = document.createElement('span');
  reply.className = 'rate-response';
  reply.title = 'Estimated from visible reply text.';
  const chart = svg('svg');
  chart.setAttribute('viewBox','0 0 300 81');
  chart.setAttribute('preserveAspectRatio','none');
  chart.setAttribute('aria-hidden','true');
  const toolTrack = svg('path');
  toolTrack.setAttribute('class','rate-track');
  toolTrack.setAttribute('d','M0 27H300 M0 59H300 M0 72H300');
  chart.append(toolTrack);
  const series = new Map();
  for (const {fields} of tracks) {
    for (const field of fields) {
      const line = svg('path');
      line.setAttribute('class','rate-line rate-' + field + '-line');
      const point = svg('circle');
      point.setAttribute('class','rate-' + field + '-point');
      point.setAttribute('r','1.7');
      chart.append(line,point);
      series.set(field,{line,point});
    }
  }
  const toolBand = svg('path');
  toolBand.setAttribute('class','rate-tool-band');
  const toolMarks = svg('path');
  toolMarks.setAttribute('class','rate-tool-marks');
  chart.append(toolBand,toolMarks);
  row.append(label);
  const toolKey = document.createElement('span');
  toolKey.className = 'rate-tool-key';
  toolKey.title = work
    ? 'Observed commands, file change groups and tool calls. Marks show when actions were observed. The band shows sampled activity in progress.'
    : 'Observed Guide research calls. Marks show when calls were reported.';
  let toolCount;
  let toolsActive = false;
  let usage, threadScope = false, partial = false;
  if (work) row.append(status);
  row.append(reply,current,average,counts,toolKey,chart);
  const history = [];
  const toolEvents = [];

  function update(session, entry, now) {
    const count = work ? entry.activities?.length : session.toolCalls;
    if (toolCount !== undefined && count > toolCount) toolEvents.push(now);
    toolCount = count;
    if (work) {
      status.textContent = session.busy ? session.taskStatus || 'Waiting for Codex…' : '';
      toolsActive = session.busy && !!entry.activities?.some(activity => activity.status === 'inProgress');
    }
    const nextThreadScope = !session.tokenUsage && !!session.threadTokenUsage;
    if (usage && nextThreadScope !== threadScope) {
      // Thread and turn counters have different baselines.
      for (const point of history) point.counts = {reply:point.counts.reply};
    }
    threadScope = nextThreadScope;
    usage = session.tokenUsage ?? session.threadTokenUsage;
    partial = !session.busy && entry.status !== 'completed';
  }

  function draw(sample, graphic, length, complete = false) {
    const response = Math.ceil(length / 4);
    reply.textContent = '≈' + formatCount(response) + ' reply tokens';
    counts.hidden = !graphic && !usage;
    const scope = threadScope ? 'Thread tokens' : partial ? 'Observed turn tokens' : 'Turn tokens';
    reported.textContent = scope + ' ' + formatCount(usage?.total);
    input.textContent = 'Input ' + formatCount(usage?.input) + ' · Cached ' + formatCount(usage?.cached);
    output.textContent = 'Output ' + formatCount(usage?.output) + ' · Reasoning ' + formatCount(usage?.reasoning);
    toolKey.hidden = !graphic;
    toolKey.textContent = toolCount === undefined ? 'Tool activity unavailable'
      : toolCount.toLocaleString('en-AU') + (toolCount === 1 ? ' tool action' : ' tool actions');
    current.textContent = '≈' + sample.current.toFixed(1) + ' tok/s';
    average.textContent = '10s avg ' + sample.average.toFixed(1);
    current.hidden = average.hidden = complete;
    chart.setAttribute('display',graphic ? 'block' : 'none');
    history.push({time:sample.time, counts:{...usage,reply:response}, toolsActive});
    while (history[0].time < sample.time - graphWindow) history.shift();
    while (toolEvents.length && toolEvents[0] < sample.time - graphWindow) toolEvents.shift();
    if (!graphic) return;
    const x = time => (297 - (sample.time - time) * 294 / graphWindow).toFixed(1);
    for (const {fields,top,bottom} of tracks) {
      const peak = Math.max(1,...history.flatMap(point => fields.map(field => point.counts[field] ?? 0)));
      const y = count => (bottom - (bottom - top)*count/peak).toFixed(1);
      for (const field of fields) {
        const {line,point} = series.get(field);
        let hasPrevious = false;
        const path = history.map(sample => {
          const count = sample.counts[field];
          const segment = count === undefined ? '' : hasPrevious
            ? 'H' + x(sample.time) + 'V' + y(count) : 'M' + x(sample.time) + ' ' + y(count);
          hasPrevious = count !== undefined;
          return segment;
        });
        line.setAttribute('d',path.join(''));
        const latest = history.at(-1)?.counts[field];
        point.setAttribute('display',latest === undefined ? 'none' : 'block');
        if (latest !== undefined) {
          point.setAttribute('cx',x(sample.time));
          point.setAttribute('cy',y(latest));
        }
      }
    }
    if (work) {
      const segments = history.map((point,index) => point.toolsActive && history[index + 1]
        ? 'M' + x(point.time) + ' 72H' + x(history[index + 1].time) : '');
      toolBand.setAttribute('d',segments.filter(Boolean).join(' '));
    }
    toolMarks.setAttribute('d',toolEvents.map(time => 'M' + x(time) + ' 68v8').join(' '));
  }
  return {row,draw,update};
}

export function liveRates(panel) {
  const streams = new Map();
  let mode = 'off', timer;
  function remove(name, stream) {
    stream.view.row.remove();
    streams.delete(name);
  }
  function syncPanel() {
    panel.hidden = streams.size === 0;
    if (panel.hidden && timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  }
  function tick() {
    const now = performance.now();
    for (const [name,stream] of streams) {
      const {rate,view,expires} = stream;
      if (expires === undefined) view.draw(rate.sample(now),mode === 'graph',rate.length);
      else if (now >= expires) remove(name,stream);
    }
    syncPanel();
  }
  function observe(name, session) {
    if (mode === 'off') return;
    const entry = session.entries?.at(-1);
    const active = session.busy && entry?.status === 'inProgress';
    const previous = streams.get(name);
    const length = entry?.reply?.length ?? 0;
    if (previous && entry && previous.id === entry.id) {
      if (active && previous.expires === undefined) {
        const now = performance.now();
        previous.rate.observe(now,length);
        previous.view.update(session,entry,now);
        return;
      }
      if (mode === 'graph' && !session.busy) {
        if (previous.expires === undefined) {
          const now = performance.now();
          previous.view.update(session,entry,now);
          previous.view.draw(previous.rate.sample(now),true,length,true);
          previous.expires = now + completionHold;
        }
        return;
      }
    }
    if (previous) remove(name,previous);
    if (active) {
      const view = rowFor(name);
      const rate = new OutputRate(performance.now(),length);
      streams.set(name,{id:entry.id, rate, view});
      view.update(session,entry,rate.start);
      view.draw(rate.sample(rate.start),mode === 'graph',rate.length);
      panel.append(view.row);
      if (timer === undefined) timer = window.setInterval(tick,500);
    }
    syncPanel();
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
