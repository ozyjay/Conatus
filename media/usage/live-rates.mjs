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
const graphWindow = 30000;
const completionHold = 10000;

function rowFor(name) {
  const row = document.createElement('div');
  row.className = 'rate-row';
  const work = name === 'Work';
  const tooltip = 'Estimated reply speed in tokens per second. The first number covers the last second. The second is the 10-second average.';
  const label = document.createElement('strong');
  label.textContent = name;
  const status = document.createElement('span');
  status.className = 'rate-status';
  const reasoning = document.createElement('span');
  reasoning.className = 'rate-reasoning';
  reasoning.title = 'Reported reasoning tokens. Counts update when the provider reports usage.';
  reasoning.hidden = true;
  const current = document.createElement('span');
  const average = document.createElement('span');
  current.title = tooltip;
  average.title = tooltip;
  const total = document.createElement('span');
  total.className = 'rate-response';
  total.title = 'Estimated from visible reply text.';
  const chart = svg('svg');
  chart.setAttribute('viewBox','0 0 300 54');
  chart.setAttribute('preserveAspectRatio','none');
  chart.setAttribute('aria-hidden','true');
  const responseLine = svg('polyline');
  const reasoningLine = svg('polyline');
  reasoningLine.setAttribute('class','rate-reasoning-line');
  const reasoningPoint = svg('circle');
  reasoningPoint.setAttribute('class','rate-reasoning-point');
  reasoningPoint.setAttribute('r','2');
  const toolTrack = svg('path');
  toolTrack.setAttribute('class','rate-tool-track');
  toolTrack.setAttribute('d','M0 45H300');
  const toolBand = svg('path');
  toolBand.setAttribute('class','rate-tool-band');
  const toolMarks = svg('path');
  toolMarks.setAttribute('class','rate-tool-marks');
  chart.append(responseLine,reasoningLine,reasoningPoint,toolTrack,toolBand,toolMarks);
  row.append(label);
  const toolKey = document.createElement('span');
  toolKey.className = 'rate-tool-key';
  toolKey.title = work
    ? 'Observed commands, file change groups and tool calls. Marks show when actions were observed. The band shows sampled activity in progress.'
    : 'Observed Guide research calls. Marks show when calls were reported.';
  let toolCount;
  let toolsActive = false;
  let reasoningCount, threadReasoningCount;
  if (work) row.append(status);
  row.append(total,reasoning,toolKey,current,average,chart);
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
    reasoningCount = session.reasoningTokens;
    threadReasoningCount = session.threadReasoningTokens;
  }

  function draw(sample, graphic, length, complete = false) {
    const response = Math.ceil(length / 4);
    total.textContent = '≈' + response.toLocaleString('en-AU') + ' reply tokens';
    const count = reasoningCount ?? threadReasoningCount;
    reasoning.hidden = !graphic && count === undefined;
    reasoning.textContent = count === undefined ? 'Reasoning —' :
      count.toLocaleString('en-AU') + (reasoningCount === undefined ? ' thread reasoning tokens' : ' reasoning tokens');
    toolKey.hidden = !graphic;
    toolKey.textContent = toolCount === undefined ? 'Tool activity unavailable'
      : toolCount.toLocaleString('en-AU') + (toolCount === 1 ? ' tool action' : ' tool actions');
    current.textContent = '≈' + sample.current.toFixed(1) + ' tok/s';
    average.textContent = '10s avg ' + sample.average.toFixed(1);
    current.hidden = average.hidden = complete;
    chart.setAttribute('display',graphic ? 'block' : 'none');
    history.push({time:sample.time, response, reasoning:reasoningCount, toolsActive});
    while (history[0].time < sample.time - graphWindow) history.shift();
    while (toolEvents.length && toolEvents[0] < sample.time - graphWindow) toolEvents.shift();
    if (!graphic) return;
    const peak = Math.max(1,...history.map(point => Math.max(point.response,point.reasoning ?? 0)));
    const x = time => (297 - (sample.time - time) * 294 / graphWindow).toFixed(1);
    const y = count => (36 - 33*count/peak).toFixed(1);
    const position = (point, value) => x(point.time) + ',' + y(value);
    responseLine.setAttribute('points',history.map(point => position(point,point.response)).join(' '));
    const reported = history.filter(point => point.reasoning !== undefined);
    const steps = reported.flatMap((point,index) => index === 0 ? [position(point,point.reasoning)] :
      [position(point,reported[index - 1].reasoning),position(point,point.reasoning)]);
    reasoningLine.setAttribute('points',reasoningCount === undefined ? '' : steps.join(' '));
    reasoningPoint.setAttribute('display',reasoningCount === undefined ? 'none' : 'block');
    if (reasoningCount !== undefined) {
      reasoningPoint.setAttribute('cx',x(sample.time));
      reasoningPoint.setAttribute('cy',y(reasoningCount));
    }
    if (work) {
      const segments = history.map((point,index) => point.toolsActive && history[index + 1]
        ? 'M' + x(point.time) + ' 45H' + x(history[index + 1].time) : '');
      toolBand.setAttribute('d',segments.filter(Boolean).join(' '));
    }
    toolMarks.setAttribute('d',toolEvents.map(time => 'M' + x(time) + ' 41v8').join(' '));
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
      if (active) {
        previous.expires = undefined;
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
