export const effortLabels = {
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
  off: 'Thinking off',
  on: 'Thinking on',
};

/**
 * @typedef {import('../response-length.cjs').ResponseLength} ResponseLength
 * @typedef {{effort:string, purpose:string, work:string, reason:string, question?:never,
 *   factors?:string[], interaction?:string, modelId?:string, responseLength?:ResponseLength}} Recommendation
 * @typedef {{responseLength:ResponseLength, effort?:never, question?:never, modelId?:never, purpose:string, work:string, reason:string}} LengthRecommendation
 * @typedef {Recommendation | LengthRecommendation | {question:string, effort?:never, purpose?:never, work?:never, reason?:never, modelId?:never, responseLength?:never}} Advice
 */

/** @param {string} effort @param {string} purpose @param {string} work @param {string} reason */
function advice(effort, purpose, work, reason) {
  return { effort, purpose, work, reason };
}

// Keep a short subject in the explanation, without copying pasted material into the chip.
/** @param {string} prompt @param {string} fallback */
function subject(prompt, fallback) {
  const text = prompt.replace(/^[\w-]+\s+/, '').split(/[:?!]|\.\s|\s+(?:and then|then|so that|without|given|while)\s/i, 1)[0]
    .replace(/[.,;]+$/, '').trim();
  return text && text.length <= 72 && !/[{}<>]/.test(text) ? text : fallback;
}

const comparison = /^(?:compare|contrast|weigh|evaluate|choose between|decide between|(?:explain|what (?:is|are)) (?:the )?(?:differences?|trade-offs?|pros and cons|advantages))\s+\S/i;
const decision = /\b(?:recommend|choose|decide|pick|which|should we|best)\b|^should\b/i;
const constraints = /\b(?:given|criteria|constraints|trade-offs?|failure modes?|while|justify|budget|deadline|latency|cost|risks?)\b/i;
const improvement = /^(?:(?:improve|optimise|optimize|refactor|enhance|simplify|clean up|beef up)\s+|make\s+.+\s+better\b)/i;
const outcome = /\b(?:so (?:that|it|we|users)|without|by|in order to|to (?:reduce|prevent|avoid|make|support|handle|allow|ensure|speed|fix|remove|stop)|faster|slower|latency|memory usage|load time|performance|readability|accessibility|reliability)\b|\d+\s*(?:%|ms\b)/i;
const vagueTarget = /^(?:fix|change|update|build|implement|add|do|make|improve) (?:it|this|that|something|things|the issue|the problem|the bug)(?: better| work)?[.!?]*$/i;

/** @param {string} draft */
export function isShortFollowUp(draft) {
  return /^(?:please )?(?:go ahead|proceed|do (?:it|that)|implement (?:it|this|that))[.!?]*$/i.test(draft.trim());
}

/** @param {string} prompt */
function compare(prompt) {
  if (decision.test(prompt) && constraints.test(prompt)) {
    return advice('high', 'Choose an option that fits the stated priorities.',
      'Compare the options against the constraints and justify the recommendation.',
      'The decision requires weighing competing priorities and explaining which trade-offs matter.');
  }
  const options = /^(?:compare|contrast|evaluate)\b/i.test(prompt) ? subject(prompt, 'the alternatives') : 'the alternatives';
  return advice('medium', 'Compare ' + options + '.',
    'Identify the relevant criteria and explain the trade-offs.',
    'The comparison calls for judgement about which differences matter.');
}

/** @param {string} prompt @returns {Recommendation | Extract<Advice, {question:string}> | null} */
function assessChat(prompt) {
  if (/^(?:draft|write|compose) (?:an? |the )?(?:email|message|letter|reply|outline|report|post)[.!?]?$/i.test(prompt)) {
    return { question: 'What should the draft accomplish, and who will read it?' };
  }
  if (vagueTarget.test(prompt) || (improvement.test(prompt) && !outcome.test(prompt))) {
    return { question: 'What outcome should the improvement achieve?' };
  }
  if (comparison.test(prompt) || (/^(?:which|should|recommend)\b/i.test(prompt) && /\b(?:or|between|versus|vs)\b/i.test(prompt))) {
    return compare(prompt);
  }
  if (/^(?:plan|outline|design|develop|create|draft|write|put together)\b/i.test(prompt) &&
      /\b(?:plan|roadmap|strategy|itinerary|schedule)\b/i.test(prompt)) {
    if (constraints.test(prompt) || /\b(?:dependencies|contingencies|milestones|phases)\b/i.test(prompt)) {
      return advice('high', 'Build a feasible plan around the stated constraints.',
        'Sequence the work, check dependencies and explain where priorities compete.',
        'A choice in one part of the plan can change what is feasible later.');
    }
    return advice('medium', 'Turn the goal into an actionable plan.',
      'Break the goal into stages and identify the next steps.',
      'The steps need to fit together in a useful order.');
  }
  if (/^(?:summari[sz]e|condense|shorten|recap|extract|give me a summary)\b/i.test(prompt)) {
    if (/\b(?:conflicting|contradictory|reconcile|disagree|inconsistencies|assess the evidence)\b/i.test(prompt)) {
      return advice('high', 'Explain where the sources agree and disagree.',
        'Match claims to evidence, reconcile differences and flag unresolved points.',
        'Conflicting claims need to be checked before drawing a conclusion.');
    }
    return advice('low', 'Distil the supplied information into the requested format.',
      'Keep the main points and important qualifications, then check the length.',
      'The task is to condense existing material.');
  }
  if (/^(?:rewrite|rephrase|proofread|translate|polish|reword)\s+/i.test(prompt)) {
    return advice('low', 'Adapt the wording while preserving the meaning.',
      'Revise the text for the requested audience, language or tone and check factual details.',
      'The original text provides the content and limits the scope of the edit.');
  }
  if (/^(?:brainstorm|suggest|list|generate|give me|come up with)\b/i.test(prompt) &&
      /\b(?:ideas|options|names|suggestions|approaches|ways|topics)\b/i.test(prompt)) {
    return advice('medium', 'Generate distinct options for the stated goal.',
      'Explore different angles, remove near-duplicates and explain how each option fits.',
      'Useful alternatives need variety as well as relevance.');
  }
  if (/^(?:draft|write|compose)\s+.+/i.test(prompt) &&
      /\b(?:about|for|cover(?:s|ing)?|to|asking|thanking|inviting|confirming|explaining)\b/i.test(prompt)) {
    const brief = /\b(?:short|brief|quick|email|message|reply)\b/i.test(prompt);
    return brief
      ? advice('low', 'Produce a brief draft for the stated purpose.',
        'Turn the supplied points into clear wording and fit the requested length.',
        'The draft defines a small deliverable and gives it a direction.')
      : advice('medium', 'Draft ' + subject(prompt, 'the requested text') + '.',
        'Organise the main points and adapt the structure and tone to the audience.',
        'The response needs a coherent structure and a consistent voice.');
  }
  if (/^(?:define\s+\S|what does\s+.+\s+mean[?.!]*$)/i.test(prompt) ||
      /^what (?:is|are) (?:an? )?[\w-]+(?: [\w-]+){0,2}[?.!]*$/i.test(prompt)) {
    return advice('low', 'Clarify what the specified term means.',
      'Give a plain-language definition with enough context to make it clear.',
      'The question asks for a focused explanation of one term.');
  }
  if (/^(?:extract|from .+?, extract)\s+.+:\s*\S/i.test(prompt)) {
    return advice('low', 'Return the requested detail from the supplied text.',
      'Identify the matching value and follow the requested format.',
      'The source and the requested detail are both supplied.');
  }
  if (/^(?:design|construct) (?:an? )?(?:reproducible )?(?:test|comparison|timeline)\b/i.test(prompt)) {
    return advice('medium', 'Show how to distinguish the expected outcomes.',
      'Describe the initial conditions, steps and observations that separate the cases.',
      'The answer needs a concrete scenario and a way to evaluate it.');
  }
  if (/^(?:explain|why|how|what|walk (?:me )?through|use an example to|teach me)\s+/i.test(prompt)) {
    return advice('medium', 'Make the underlying reasoning clear.',
      'Break the explanation into steps and use an example to connect them.',
      'The answer needs to show how the parts relate.');
  }
  if (/\bhow would you (?:isolate|investigate|diagnose|reproduce)\b/i.test(prompt)) {
    return advice('high', 'Plan how to distinguish the possible causes.',
      'Hold other inputs fixed, vary each suspected factor and identify the evidence that would distinguish the causes.',
      'The investigation needs to distinguish several plausible explanations.');
  }
  if (/(?:^|[.!?,]\s+)(?:which|can|does|is|will|would|should|what)\b[^?]*\?$/i.test(prompt)) {
    return advice('low', 'Answer the question using the stated situation.',
      'Apply the relevant rule to the given conditions and briefly explain the result.',
      'The question asks for one outcome under specified conditions.');
  }
  return null;
}

const intermittent = /\b(?:sometimes|intermittent(?:ly)?|sporadic(?:ally)?|flaky|randomly|occasionally|only (?:in CI|under load)|race conditions?|deadlocks?|timing[- ]dependent)\b/i;
const investigation = /\b(?:why|investigate|diagnose|debug|find out|trace|reproduce|root cause|troubleshoot)\b/i;
const failure = /\b(?:fails?|failed|failure|crash(?:es|ing)?|errors?|broken|breaks?|regression|hangs?|freezes?|timeouts?|duplicates?|twice|stops? working|doesn['’]t|won['’]t|cannot|can['’]t)\b/i;
const change = /^(?:add|build|implement|create|introduce|support|enable|disable|remove|replace|update|change|rename|move|extend|integrate|wire up|make|persist|remember|allow|fix|resolve|repair|prevent|stop|migrate|upgrade|convert|redesign|rewrite)\s/i;
const broad = /\b(?:across (?:all|multiple|every|the entire)|repo[- ]wide|codebase[- ]wide|entire (?:app|repository|codebase)|end[- ]to[- ]end|full[- ]stack|multiple (?:services|packages|modules)|front[- ]?end and (?:the )?back[- ]?end|backwards? compatib\w*|zero downtime|without (?:breaking|losing)|rollback|data loss)\b/i;
const migration = /\b(?:migrate|migration|migrating|backfill)\b/i;
const performance = /\b(?:latency|slow|faster|performance|memory (?:usage|leak)|load times?|speed up|throughput|bottleneck)\b/i;
const runTests = /^run\s+(?:(?:npm\s+(?:run\s+)?test|node\s+--test|(?:unit |integration |regression |the |existing )*tests?)\b)/i;
const scopedAction = /^in\s+(?:`[^`]+`|[\w./-]+\.[\w-]+),\s*/i;

const verification = /^(?:test|exercise|track|construct|review|audit|trace|design|build|compare|verify|add|derive|check|investigate)\b/i;
const ordering = /\b(?:interleav\w*|out[- ]of[- ]order|in flight|pending|stale|delayed|late|interrupted|replayed|overlapping|concurrent|racing)\b/i;
const state = /\b(?:events?|transitions?|timelines?|recovery|replies|requests?|responses?|submissions?|acceptance|rejection|switch(?:ing)?|withdrawals?|revoked|permissions?)\b/i;
const reasoning = /\b(?:invariants?|counterexamples?|verification matrix|recovery matrix|every feasible ordering|independent expected (?:timeline|sequence))\b/i;

/** Describe draft signals for Apple without choosing an outcome, model or effort.
 * @param {string} draft
 */
export function draftObservations(draft) {
  const text = draft.trim().replace(/\s+/g, ' ').replace(/^(?:(?:can|could|would) (?:you|we) |please )+/i, '');
  const observations = [];
  if (vagueTarget.test(text) || (improvement.test(text) && !outcome.test(text))) {
    observations.push('Change requested with no obvious success criterion in the draft');
  }
  if (/\?$/.test(text)) observations.push('Explicit question');
  if (/^(?:trace|explain|describe|walk (?:me )?through|compare|distinguish|review|audit|design a comparison|use an example)\b/i.test(text))
    observations.push('Analysis or explanation requested');
  if (/^(?:locate|find where|extract|from .+?, extract|identify where)\b/i.test(text))
    observations.push('Lookup or extraction requested');
  if (runTests.test(text)) observations.push('Existing test run requested');
  if (/\b(?:assert|verify|validate|ensure|confirm|test|tests|regression)\b/i.test(text))
    observations.push('Verification mentioned');
  if (intermittent.test(text)) observations.push('Intermittent behaviour mentioned');
  if (ordering.test(text) && state.test(text)) observations.push('Potential event ordering dependency');
  if (broad.test(text) || /\b(?:cross[- ](?:component|layer|service|mode)|across .{1,60} and )/i.test(text))
    observations.push('Multiple areas may interact');
  if (reasoning.test(text)) observations.push('Explicit reasoning about cases or invariants');
  return observations;
}

/** @param {string} prompt @returns {Recommendation | Extract<Advice, {question:string}> | null} */
function assessCodex(prompt) {
  if (/^(?:implement|do) (?:it|this|that)[.!]?$/i.test(prompt)) return null;
  if (vagueTarget.test(prompt)) return { question: 'What behaviour do you expect, and what happens today?' };
  if (runTests.test(prompt)) {
    return advice('low', 'Verify the current test results.', 'Run the requested tests and report the results.',
      'The test suite already defines the checks.');
  }
  if (/^(?:trace|inspect|read)\s/i.test(prompt) && /\b(?:cite|explain|describe)\b/i.test(prompt) &&
      !/\b(?:investigate|diagnose|debug|root cause|reproduce)\b/i.test(prompt)) {
    return advice('medium', 'Explain the specified code path.',
      'Inspect the relevant code, trace the behaviour and cite the source.',
      'The explanation needs to match the actual implementation.');
  }
  const debugging = investigation.test(prompt) || /^(?:fix|resolve|repair)\b/i.test(prompt) || failure.test(prompt);
  const editing = change.test(prompt) || improvement.test(prompt);
  const reviewing = /^(?:review|audit|assess|inspect|check|analyse|analyze)\s/i.test(prompt);

  // Resolve the most demanding work before matching a small edit in the same draft.
  if (debugging && intermittent.test(prompt)) {
    return advice('high', 'Identify the cause of an intermittent failure.',
      'Trace the relevant code paths, test possible causes and verify the explanation.',
      'The failure may depend on timing or state across several steps.');
  }
  if (migration.test(prompt) && /^(?:migrate|backfill|plan|design|implement|write|review|create|add)\b/i.test(prompt)) {
    return advice('high', 'Move to the new system while preserving existing behaviour.',
      'Map dependencies, check compatibility and test both the upgrade and recovery paths.',
      'Existing installations and interrupted upgrades can expose different failures.');
  }
  if (reviewing && /\b(?:release|marketplace|production|readiness)\b/i.test(prompt)) {
    return advice('high', 'Identify issues that could block the release.',
      'Check packaging and compatibility, test a clean installation and rank remaining risks.',
      'A release depends on the installed product as well as the source and tests.');
  }
  if (reviewing && /\b(?:security|architecture|regressions?)\b/i.test(prompt)) {
    return advice('high', 'Identify risks in ' + subject(prompt, 'the project') + '.',
      'Check the implementation against its requirements, verify likely failures and rank findings by impact.',
      'The review needs evidence across behaviour, configuration and test coverage.');
  }
  if (comparison.test(prompt)) return compare(prompt);
  if (/^(?:how|show me how|test|verify|install)\b/i.test(prompt) &&
      /\b(?:release|vsix|build|package|extension)\b/i.test(prompt) && /\b(?:test|verify|install|run)\b/i.test(prompt)) {
    return advice('medium', 'Verify that the packaged build works locally.',
      'Identify the build command, explain how to install the artefact and list the checks that confirm it works.',
      'The steps depend on the project’s packaging and runtime requirements.');
  }
  if (/\b(?:bump|bumped|increment|increase|update)\b/i.test(prompt) && /\bversion\b/i.test(prompt)) {
    return advice('medium', 'Keep the release version consistent across the project.',
      'Check the versioning convention, update the relevant metadata and verify the packaged version.',
      'The version may appear in several files and in the build output.');
  }
  if (improvement.test(prompt) && !outcome.test(prompt) && !broad.test(prompt)) {
    if (/\b(?:picker|selector|dropdown)\b/i.test(prompt)) {
      return { question: 'Which selection control should change, and what should it do differently?' };
    }
    if (/\b(?:ui|interface|layout|sidebar|design|logo|appearance)\b/i.test(prompt)) {
      return { question: 'What should improve first: readability, accessibility or the layout?' };
    }
    if (/\b(?:quality|local mode|suggestions|recommendations)\b/i.test(prompt)) {
      return { question: 'Which example best shows what the current result gets wrong?' };
    }
    return { question: 'What outcome should take priority: reliability, performance or simpler code?' };
  }
  if (/^(?:fix|correct|remove)\s+.*\b(?:typos?|spelling|whitespace)\b/i.test(prompt) ||
      (/^(?:rename|change|replace|update|set)\s+.+?\s+(?:to|with)\s+\S/i.test(prompt) &&
       (/\b(?:label|button|copy|heading|text|title|tooltip|placeholder|caption)\b/i.test(prompt) ||
        /^\w+\s+["“'][^"”']+["”']\s+to\s+["“']/i.test(prompt)) &&
       !/\b(?:and|then|also)\s+(?:add|fix|update|implement|change|build|refactor)\b/i.test(prompt))) {
    return advice('low', 'Apply the specified copy change.',
      'Find the affected text, update it and verify it in context.',
      'The draft identifies a narrow wording change.');
  }
  if (performance.test(prompt) && (editing || debugging || reviewing || /^(?:speed up|reduce|measure|profile)\b/i.test(prompt))) {
    return advice('high', 'Identify and reduce the performance bottleneck.',
      'Measure a baseline, isolate the expensive path and compare results under the same workload.',
      'Several causes can produce the same symptom, so the change needs measurements.');
  }
  if (broad.test(prompt) && (editing || reviewing || debugging || /\btests?\b/i.test(prompt))) {
    return advice('high', 'Keep behaviour consistent across the affected parts of the project.',
      'Map dependencies, check each affected path and verify interactions with integration tests.',
      'A change that works in one component can still break another.');
  }
  if (/^(?:add|write|create|expand|update)\s+(?:(?:unit|integration|regression|the|a|some|more|new)\s+)*tests?\b/i.test(prompt)) {
    return advice('medium', 'Verify the requested behaviour with automated tests.',
      'Find the relevant suite, cover expected and edge cases, then run the tests.',
      'The assertions need to distinguish correct results from regressions.');
  }
  if (/\b(?:remember|persist|restore|save|forgot|forgets?|resets?|lost)\b/i.test(prompt) &&
      /\b(?:preferences?|settings?|choices?|state|sessions?|windows?)\b/i.test(prompt)) {
    return advice('medium', 'Restore the user’s choices when the relevant session opens.',
      'Trace where settings are saved, choose the right storage scope and test restoring them in a fresh session.',
      'The preference needs to survive reopening while respecting existing defaults.');
  }
  if (debugging && !reviewing && (!editing || /^(?:fix|resolve|repair|prevent|stop)\b/i.test(prompt))) {
    return advice('medium', 'Determine what causes the reported behaviour.',
      'Reproduce the symptom, follow the relevant code path and verify the cause with a focused test.',
      'The cause needs to be established before a fix can be verified.');
  }
  if (/^(?:find|locate|where|show me where)\b/i.test(prompt)) {
    return advice('low', 'Locate the relevant code in the workspace.',
      'Search for the symbol or text and confirm the match in context.',
      'The request asks for a location that can be checked directly.');
  }
  if (/^(?:explain|how|map|explore|walk me through|show me how)\b/i.test(prompt)) {
    return advice('medium', 'Explain how the relevant parts of the project fit together.',
      'Locate the entry points, trace the main calls and cite the files that connect them.',
      'The explanation needs to match the actual implementation.');
  }
  if (reviewing) {
    return advice('medium', 'Check ' + subject(prompt, 'the requested changes') + ' for issues.',
      'Inspect the affected paths and tests, then report concrete findings with file references.',
      'A useful review checks expected behaviour and edge cases.');
  }
  if (/^(?:design|plan|architect)\s/i.test(prompt)) {
    return advice('high', 'Define a workable design for the proposed change.',
      'Trace current boundaries, weigh implementation options and outline a staged verification plan.',
      'Design choices affect how components fit together and evolve.');
  }
  if (editing && /\b(?:authentication|authorisation|authorization|oauth|permissions|concurrency|synchronisation|synchronization|distributed|encryption)\b/i.test(prompt)) {
    return advice('high', 'Preserve correct behaviour across sensitive state changes.',
      'Trace the affected boundaries and verify success, failure and recovery paths.',
      'An incorrect state transition can affect other operations or users.');
  }
  if (/^(?:document|write|update|add)\b/i.test(prompt) && /\b(?:readme|documentation|docs|changelog)\b/i.test(prompt)) {
    return advice('medium', 'Bring the documentation into line with the project.',
      'Check the implementation, update the relevant sections and verify commands and links.',
      'The instructions need to match behaviour a reader can reproduce.');
  }
  if (/^(?:test|exercise|track|construct)\s/i.test(prompt) &&
      /\b(?:assert|verify|check|ensure|confirm|that|expected)\b/i.test(prompt)) {
    return advice('medium', 'Verify the requested behaviour under the stated conditions.',
      'Reproduce the scenario and check the observed result against the expected outcome.',
      'The scenario requires a targeted check with a clear success condition.');
  }
  if (editing) {
    const goal = prompt.length <= 90 && !/[{}<>]/.test(prompt)
      ? prompt[0].toUpperCase() + prompt.slice(1).replace(/[.!?]+$/, '') + '.'
      : 'Make the requested change within the existing project.';
    return advice('medium', goal,
      'Find the existing behaviour, adapt it to the request and verify the affected path.',
      'The change needs to fit existing code and preserve nearby behaviour.');
  }
  return null;
}

/** @param {string} prompt @returns {ResponseLength} */
function guideResponseLength(prompt) {
  const concise = /\b(?:briefly|concisely|in (?:a few|one|two|three|[1-3]) sentences?|one[- ]line (?:answer|summary)|short (?:answer|summary|reply|update)|just (?:give me|tell me))\b/i;
  const detailed = /\b(?:in detail|in depth|step[- ]by[- ]step|(?:detailed|comprehensive) (?:analysis|explanation|guide|plan|review|walkthrough)|with (?:(?:a|an) )?(?:worked )?examples?)\b/i;
  if (concise.test(prompt)) return 'concise';
  if (detailed.test(prompt)) return 'detailed';
  if (/^(?:define\b|what does .+ mean[?.!]*$|what (?:is|are) (?:an? )?[\w-]+(?: [\w-]+){0,2}[?.!]*$|(?:summari[sz]e|condense|shorten|recap|extract)\b)/i.test(prompt) &&
      !/\b(?:conflicting|contradictory|reconcile|assess the evidence)\b/i.test(prompt)) return 'concise';
  return 'balanced';
}

/**
 * @param {{draft:string, mode:string, model:{efforts:string[], defaultEffort?:string, id?:string}, access?:{web?:boolean,files?:boolean},
 *   history?:{assistant:string}[], automatic?:boolean}} context
 * @returns {Advice | null}
 */
export function assessDraft({ draft, mode, model, access, history, automatic }) {
  if (isShortFollowUp(draft)) {
    const previous = history?.at(-1)?.assistant?.trim();
    if (previous && /^[^\n.!?]{1,300}[.!?]?$/.test(previous))
      return assessDraft({draft:previous,mode,model,access,automatic});
  }
  const prompt = draft.trim().replace(/\s+/g, ' ')
    .replace(/^(?:and |also |(?:can|could|would|will) (?:you|we) |please |help me |i(?: would like| want| need) (?:you )?to )+/i, '')
    .replace(/^["“]([^"”]{1,24})["”] /, '$1 ');
  if (!prompt.includes(' ') || /\b(?:to|with|and|the|a|an|for|of|in|from|by|how|why|out|me|you|please|on|into|about|that|or|new|some|between)$/i.test(prompt)) return null;
  // Assess separately requested actions before checking model support. A cheaper
  // first step must not mask a harder second step the model cannot accommodate.
  const assess = mode === 'chat' ? assessChat : assessCodex;
  const actions = prompt.split(/(?:[.;] |,? (?:and then|and|then|also) )(?=(?:add|fix|build|change|implement|investigate|diagnose|debug|migrate|refactor|update|rename|review|audit|design|write|run|compare|summari[sz]e) )/i);
  const levels = ['low', 'medium', 'high'];
  const work = new Set();
  let result = null;
  for (const action of actions) {
    const candidate = assess(action.replace(scopedAction, ''));
    if (candidate && 'question' in candidate) return candidate;
    if (candidate) work.add(candidate.work);
    if (candidate && levels.indexOf(candidate.effort) > levels.indexOf(result?.effort ?? '')) result = candidate;
  }
  if (result && work.size > 1) result = {...result, work:[...work].join(' ')};
  if (mode === 'chat' && access?.files && /\b(repo|workspace|codebase|files?)\b/i.test(prompt)) {
    result ??= assessCodex(prompt);
    if (result && 'question' in result) return result;
    if (result) result = {...result, work:'Inspect relevant workspace excerpts and explain the findings.'};
  }
  // Splitting actions can hide dependencies between an event and a later assertion.
  if (result?.effort !== 'high' && verification.test(prompt) &&
      (reasoning.test(prompt) || (ordering.test(prompt) && state.test(prompt)))) {
    result = advice('high', 'Identify where the expected behaviour could break down.',
      mode === 'chat' ? 'Compare the relevant scenarios and explain which evidence distinguishes them.' :
        'Trace the affected paths and verify the expected outcome for each scenario.',
      reasoning.test(prompt) ? 'The checks must distinguish multiple cases and expose violations of the expected rules.' :
        'The order of events can change which state is valid when the result arrives.');
  }
  if (result && mode === 'chat' && access?.web && /\b(web|sources?|search)\b/i.test(prompt)) {
    result = {...result, work:'Check relevant web sources and cite the findings.'};
  }
  if (!result && mode === 'chat' && interactionFor(prompt) !== 'discuss') {
    const task = assessCodex(prompt);
    if (task && 'question' in task) return task;
    if (task) result = advice(task.effort,task.purpose,
      interactionFor(prompt) === 'execute' ? 'Prepare a proposal for review before execution.' :
        'Explain the approach within the current Guide permissions.', task.reason);
  }
  if (!result) return null;
  const effort = mode === 'chat' && model.efforts.includes('on')
    ? (result.effort === 'low' && model.efforts.includes('off') ? 'off' : 'on')
    : result.effort;
  const responseLength = mode === 'chat' ? guideResponseLength(prompt) : undefined;
  if (model.efforts.includes(effort)) return {...result, effort, ...(responseLength && {responseLength})};
  if (!responseLength) return null;
  return {purpose:result.purpose, work:result.work, reason:result.reason, responseLength};
}

// This describes a possible next action. Only the composer can select a destination.
/** @param {string} draft */
export function interactionFor(draft) {
  const text = draft.trim().replace(/^(?:(?:can|could|would) (?:you|we) |please |also,? )+/i, '').replace(scopedAction, '');
  if (/^(?:implement|rename|change|apply|fix|refactor|build|run|edit|update|remove|replace|delete|install|migrate|add|create|write tests?)\b/i.test(text)) return 'execute';
  if (/^(?:find|investigate|check|review|inspect|trace|read|search|diagnose|debug|locate|verify|audit)\b/i.test(text)) return 'inspect';
  return 'discuss';
}

/**
 * @param {Advice | null} advice
 * @param {{draft:string, model:{efforts:string[]}, correction?:boolean}} context
 */
export function explain(advice, {draft, model, correction}) {
  if (!advice?.effort || !model.efforts.includes(advice.effort)) return advice;
  const factors = advice.factors?.length ? [...advice.factors] : [advice.reason].filter(Boolean);
  let effort = advice.effort;
  if (correction) {
    const levels = Object.keys(effortLabels).filter(e => model.efforts.includes(e));
    const index = levels.indexOf(effort);
    if (effort === 'off' && model.efforts.includes('on')) effort = 'on';
    else if (index >= 0 && index < levels.indexOf('high')) effort = levels[index + 1];
    factors.push('You linked this correction to an unsuccessful result. Recheck the earlier approach and verify the fix.');
  }
  return {...advice, interaction:advice.interaction ?? interactionFor(draft), factors, effort};
}

/**
 * The reviewer checks the evidence and decides what remains. Recognise bounded
 * verification separately from the reasoning needed to implement a change.
 * @param {{goal:string, instructions:string, model:{efforts:string[]},
 *   verification?:{report?:{outcome:string}, counts:{failures:number}, unconfirmed:number},
 *   access?:{web?:boolean,files?:boolean}}} input
 * @returns {Advice | null}
 */
export function assessReview({goal, instructions, verification, model, access}) {
  const scope = goal + ' ' + instructions;
  const objective = assessChat(goal.trim());
  if (objective?.question) return objective;
  const review = assessDraft({mode:'chat', draft:'Review ' + scope, model, access});
  if (review?.question || review?.effort === 'high') return review;
  if (intermittent.test(scope) || /\b(?:concurrency|serialisation|synchronisation|race condition)\b/i.test(scope)) {
    return model.efforts.includes('high') ? advice('high', 'Check behaviour across timing and state changes.',
      'Compare the evidence with the failure conditions and identify missing verification.',
      'One successful run cannot establish that a timing issue is resolved.') : null;
  }
  const task = assessCodex(instructions.trim());
  if (task?.effort === 'low' && model.efforts.includes('low') &&
      verification?.report?.outcome === 'reported' && !verification.counts.failures && !verification.unconfirmed) {
    return advice('low','Confirm the narrow change against the reported checks.',
      'Check the result against the goal and flag missing evidence.',
      'The scope is limited and a successful test result is recorded.');
  }
  return review;
}
