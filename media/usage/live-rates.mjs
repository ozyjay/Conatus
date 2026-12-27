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
    this.changes = this.changes.filter(change => change.time > now - 1000);
    const current = this.changes.reduce((tokens, change) => tokens + change.tokens, 0);
    const elapsed = Math.max(500, now - this.start) / 1000;
    return {time:now, current:current / Math.min(1,elapsed)};
  }
}

const svg = name => document.createElementNS('http://www.w3.org/2000/svg',name);
const formatCount = count => count?.toLocaleString('en-AU') ?? '—';
const graphWindow = 30000;
const completionHold = 10000;
const tracks = [
  {fields:['input','cached'], top:4, bottom:23},
  {fields:['output','reasoning'], top:31, bottom:50},
  {fields:['reply'], top:58, bottom:77},
];
const reportedFields = ['input','cached','output','reasoning'];

function rowFor(name) {
  const row = document.createElement('div');
  row.className = 'rate-row';
  const work = name === 'Work';
  const tooltip = 'Estimated reply tokens per second over the last second.';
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
  current.title = tooltip;
  const reportedSpeed = document.createElement('span');
  reportedSpeed.title = 'Input and output tokens reported over the last second. Providers can report tokens in batches.';
  reportedSpeed.className = 'rate-reported-speed';
  const reply = document.createElement('span');
  reply.className = 'rate-response';
  reply.title = 'Estimated from visible reply text.';
  const graphLabel = document.createElement('span');
  graphLabel.className = 'rate-graph-label';
  graphLabel.textContent = 'Last 30s · new tokens per sample';
  graphLabel.title = 'From top to bottom: reported input and cache, reported output and reasoning, estimated visible reply, and tool activity.';
  const chart = svg('svg');
  chart.setAttribute('viewBox','0 0 300 98');
  chart.setAttribute('preserveAspectRatio','none');
  chart.setAttribute('aria-hidden','true');
  const toolTrack = svg('path');
  toolTrack.setAttribute('class','rate-track');
  toolTrack.setAttribute('d','M0 23H300 M0 50H300 M0 77H300 M0 90H300');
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
  let usage, observed = false, partial = false, seenUsage = false, previousLength;
  let reportedIncrements = {};
  const recentReports = [];
  if (work) row.append(status);
  row.append(reply,current,reportedSpeed,counts,toolKey,graphLabel,chart);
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
    const nextUsage = session.tokenUsage;
    const nextObserved = !!session.tokenUsageObserved;
    if (!nextUsage || (usage && nextObserved !== observed)) recentReports.length = 0;
    const report = {time:now, input:0, output:0};
    for (const field of reportedFields) {
      const total = nextUsage?.[field];
      const previous = usage?.[field];
      if (total === undefined || (usage && nextObserved !== observed) || (previous !== undefined && total < previous)) {
        // Missing data, a counter reset and a change of scope each break the baseline.
        delete reportedIncrements[field];
      } else if (previous !== undefined) {
        const added = total - previous;
        reportedIncrements[field] = (reportedIncrements[field] ?? 0) + added;
        if (field === 'input' || field === 'output') report[field] = added;
      } else if (!seenUsage && previousLength !== undefined) {
        // A first turn total is a report for this turn, often sent only at completion.
        reportedIncrements[field] = total;
        if (field === 'input' || field === 'output') report[field] = total;
      }
    }
    if (report.input || report.output) recentReports.push(report);
    observed = nextObserved;
    usage = nextUsage;
    seenUsage ||= !!usage;
    partial = !session.busy && entry.status !== 'completed';
  }

  function draw(sample, graphic, length, complete = false) {
    const response = Math.ceil(length / 4);
    reply.textContent = '≈' + formatCount(response) + ' reply tokens';
    counts.hidden = !graphic && !usage;
    const scope = observed || partial ? 'Observed turn tokens' : 'Turn tokens';
    reported.textContent = scope + ' ' + formatCount(usage?.total);
    input.textContent = 'Input ' + formatCount(usage?.input) + ' · Cached ' + formatCount(usage?.cached);
    output.textContent = 'Output ' + formatCount(usage?.output) + ' · Reasoning ' + formatCount(usage?.reasoning);
    toolKey.hidden = !graphic;
    graphLabel.hidden = !graphic;
    toolKey.textContent = toolCount === undefined ? 'Tool activity unavailable'
      : toolCount.toLocaleString('en-AU') + (toolCount === 1 ? ' tool action' : ' tool actions');
    current.textContent = sample.current > 0 ? 'Reply ≈' + sample.current.toFixed(1) + ' tok/s' : '';
    current.hidden = complete || !current.textContent;
    while (recentReports.length && recentReports[0].time <= sample.time - 1000) recentReports.shift();
    const rates = ['input','output'].map(field => {
      const tokens = recentReports.reduce((total, report) => total + report[field], 0);
      return tokens ? (field === 'input' ? 'Input ' : 'Output ') + formatCount(tokens) + ' tok/s' : '';
    });
    reportedSpeed.textContent = rates.filter(Boolean).join(' · ');
    reportedSpeed.hidden = complete || !reportedSpeed.textContent;
    chart.setAttribute('display',graphic ? 'block' : 'none');
    const increments = {...reportedIncrements,
      reply: previousLength === undefined ? 0 : Math.max(0, length - previousLength) / 4};
    reportedIncrements = Object.fromEntries(reportedFields.filter(field => usage?.[field] !== undefined).map(field => [field,0]));
    previousLength = length;
    history.push({time:sample.time, counts:increments, toolsActive});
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
        ? 'M' + x(point.time) + ' 90H' + x(history[index + 1].time) : '');
      toolBand.setAttribute('d',segments.filter(Boolean).join(' '));
    }
    toolMarks.setAttribute('d',toolEvents.map(time => 'M' + x(time) + ' 86v8').join(' '));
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
