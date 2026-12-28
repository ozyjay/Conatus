const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { ChatGptAuth, hostKey, sessionKey } = require('../src/providers/chatgpt-auth.cjs');
const { adoptRegistration, sharedChatGptAuth } = require('../src/providers/chatgpt-registration.cjs');
const { ChatGptConnection, requestAdvice } = require('../src/providers/chatgpt-assessment.cjs');
const { parseAdvice } = require('../src/providers/model-assessment.cjs');
const { GuideReview } = require('../src/workflow/guide-review.cjs');

test('a checker can name an alternate only with effort supported by that exact model', () => {
  const candidate = {id:'alternate',efforts:['high']};
  const advice = {kind:'recommend',effort:'high',modelId:'alternate',purpose:'Find a cause.',
    work:'Trace the queue restart.',reason:'State and timing affect the result.'};
  const parse = fields => parseAdvice(JSON.stringify({...advice,...fields}), ['medium'], [candidate]);
  assert.equal(parse().advice.modelId,candidate.id);
  assert.equal(parse().advice.effort,'high');
  assert.equal(parse({effort:'medium'}).outcome,'unsupported-effort');
  assert.equal(parse({modelId:'unknown'}).outcome,'unsupported-effort');
  assert.throws(() => parse({modelId:'',effort:'medium'}), {code:'invalid-assessment'});
  assert.equal(parseAdvice(JSON.stringify({...advice, modelId:'', effort:'medium'}), ['medium']).advice.effort,'medium');
  assert.equal(parseAdvice(JSON.stringify({kind:'clarify',question:'Which outcome matters?'}),[]).outcome,'clarification');
});
test('checker response lengths are validated independently of the Guide model and effort', () => {
  const recommendation = {kind:'recommend', effort:'high', responseLength:'concise',
    purpose:'Resolve the decision.', work:'Compare the evidence.', reason:'The reasoning needs verification.'};
  for (const [mode, length, expected] of [
    ['chat', 'concise', 'concise'], ['chat', 'extra long', undefined], ['codex', 'concise', undefined],
  ]) {
    const result = parseAdvice(JSON.stringify({...recommendation, responseLength:length}), ['high'], [], mode);
    assert.equal(result.advice?.effort, 'high');
    assert.equal(result.advice?.responseLength, expected);
  }
  const lengthOnly = JSON.stringify({...recommendation, kind:'length', effort:''});
  assert.deepEqual(parseAdvice(lengthOnly, [], [], 'chat').advice, {
    responseLength:'concise', purpose:recommendation.purpose, work:recommendation.work, reason:recommendation.reason,
  });
  assert.throws(() => parseAdvice(lengthOnly, ['high'], [], 'chat'), {code:'invalid-assessment'});
  assert.throws(() => parseAdvice(lengthOnly, [], [], 'codex'), {code:'invalid-assessment'});
});

const { resolveModel } = require('../src/codex/codex-session.cjs');

test('manual catalogue refresh restores a returning Guide choice with its documented effort levels', async t => {
  const connection = new ChatGptConnection({ current: async () => ({accessToken:'fixture'}) }, () => {},
    { chatModelPreference:'gpt-6-sol' });
  let ids = ['gpt-6.1-sol'];
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    models:ids.map(slug => ({slug, visibility:'list'})),
  }));
  await connection.connect(false);
  const first = connection.chatModel;
  assert.deepEqual(first.efforts, ['low','medium','high','xhigh','max']);
  ids = [...ids, 'gpt-6-sol'];
  assert.equal(await connection.refreshModelList(), true);
  assert.equal(connection.models[0], first);
  assert.equal(connection.chatModel.id, 'gpt-6-sol');
  assert.deepEqual(connection.chatModel.efforts, ['none', ...first.efforts]);
  ids = [];
  assert.equal(await connection.refreshModelList(), false);
  assert.equal(connection.chatModel.id, 'gpt-6-sol');
});

test('Guide asks the checker to weigh model fit for a repository-wide review', async () => {
  const luna = { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', efforts: ['medium', 'high'] };
  const astra = { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', efforts: ['medium', 'high'] };
  const input = { draft: 'Review the entire repository for architecture and design smells.\nCite the affected files.',
    mode: 'chat', allowedEfforts: luna.efforts, targetModel: luna.id, candidateModels: [luna, astra] };
  const reason = 'This model suits cross-component code analysis, and High supports tracing dependencies and verifying findings.';
  let recommendation = {modelId:astra.id, reason};
  const client = { responses: { async *create({ model, instructions, input: messages }) {
    assert.equal(model, 'gpt-6-luna');
    assert.deepEqual(JSON.parse(messages[0].content), { ...input, history: [] });
    assert.match(instructions, /whole-repository architecture review/);
    assert.match(instructions, /gpt-5\.6-luna: Suited to cost-sensitive/);
    assert.match(instructions, /gpt-6\.3-astra: Low suits a clear brief/);
    assert.doesNotMatch(instructions, /gpt-6-luna:/);
    assert.match(instructions, /compare the available reply or task models for this draft before choosing effort/);
    assert.match(instructions, /explain why its capabilities fit this draft and why the effort level fits the work, even when retaining targetModel/);
    assert.match(instructions, /set modelId to the exact ID of the chosen candidate, including when retaining targetModel/);
    const text = JSON.stringify({ kind: 'recommend', effort: 'high', ...recommendation,
      purpose: 'Identify repository-wide design smells.', work: 'Trace dependencies and verify findings against code and tests.' });
    yield { type: 'response.completed', response: {
      output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
    } };
  } } };
  const check = () => requestAdvice(client, 'gpt-6-luna', input, new AbortController().signal);
  const { advice } = await check();
  assert.equal(advice.modelId, astra.id);
  assert.equal(advice.effort, 'high');
  assert.equal(advice.reason, reason);
  recommendation = {modelId:luna.id, reason:'This model can review the available files, and High suits the scope.'};
  assert.equal((await check()).advice.modelId, luna.id);
  const conflictingReason = 'Choose gpt-6.3-astra for code analysis across components.';
  recommendation = {modelId:'', reason:conflictingReason};
  await assert.rejects(check(), {code:'invalid-assessment'});
  recommendation = {modelId:luna.id, reason:conflictingReason};
  await assert.rejects(check(), {code:'invalid-assessment'});
});

test('ChatGPT sign-in and assessment use the consented account and ignore the submitted conversation', async t => {
  const { exportJWK, generateKeyPair, SignJWT } = await import('jose');
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const storagePath = await mkdtemp(join(tmpdir(), 'conatus-auth-'));
  t.after(() => rm(storagePath, { recursive: true, force: true }));
  const store = new Map();
  const browserFetch = fetch;
  let authorisation;
  let refreshes = 0;
  const scopes = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
  const secrets = {
    onDidChange: () => assert.fail(),
    async get(key) { return store.get(key); },
    async store(key, value) { store.set(key, value); },
  };
  const auth = new ChatGptAuth({
    storagePath,
    secrets,
    async openExternal(value) {
      authorisation = new URL(value);
      assert.equal(authorisation.origin, 'https://auth.openai.com');
      assert.equal(authorisation.searchParams.get('client_id'), 'dynamic_agent_client');
      assert.equal(authorisation.searchParams.get('scope'), scopes);
      const callback = new URL(authorisation.searchParams.get('redirect_uri') ?? '');
      callback.searchParams.set('client_id', 'oaiapp_fixture');
      callback.searchParams.set('code', 'fixture-code');
      callback.searchParams.set('state', 'unrelated');
      assert.equal((await browserFetch(callback)).status, 404);
      callback.searchParams.set('state', authorisation.searchParams.get('state') ?? '');
      assert.equal((await browserFetch(callback)).status, 200);
      return true;
    },
  });
  const draft = 'Go ahead.';
  const history = [{ user: 'I need to choose a plan.', assistant: 'Shall I compare the costs across both options?' }];
  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const url = new URL(input);
    if (url.href === 'https://auth.openai.com/api/accounts/oauth/token') {
      const params = new URLSearchParams(options.body);
      assert.equal(params.get('client_id'), 'oaiapp_fixture');
      assert.equal(params.get('resource'), 'https://api.openai.com/v1');
      if (params.get('grant_type') === 'refresh_token') {
        refreshes++;
        assert.equal(params.get('refresh_token'), 'initial-refresh');
        return Response.json({
          access_token: 'renewed-access', refresh_token: 'renewed-refresh',
          token_type: 'Bearer', expires_in: 3600,
        });
      }
      assert.equal(params.get('code'), 'fixture-code');
      assert.equal(params.get('redirect_uri'), authorisation.searchParams.get('redirect_uri'));
      const challenge = createHash('sha256').update(params.get('code_verifier') ?? '').digest('base64url');
      assert.equal(challenge, authorisation.searchParams.get('code_challenge'));
      const idToken = await new SignJWT({ nonce: authorisation.searchParams.get('nonce'), email: 'fixture@example.test' })
        .setProtectedHeader({ alg: 'RS256', kid: 'fixture' })
        .setIssuer('https://auth.openai.com').setAudience('oaiapp_fixture')
        .setSubject('fixture-account').setExpirationTime('1h').sign(privateKey);
      return Response.json({
        access_token: 'initial-access', refresh_token: 'initial-refresh', id_token: idToken,
        token_type: 'Bearer', expires_in: 40, scope: scopes,
      });
    }
    if (url.href === 'https://auth.openai.com/.well-known/jwks.json') {
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal instanceof AbortSignal);
      return Response.json({ keys: [{ ...(await exportJWK(publicKey)), kid: 'fixture' }] });
    }
    if (url.href === 'https://api.openai.com/v1/models') {
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer initial-access');
      return Response.json({ models: [
        { slug: 'hidden-mini', visibility: 'hidden' },
        { slug: 'gpt-6.3-astra', visibility: 'list' },
        { slug: 'fixture-mini', visibility: 'list', display_name: 'Fixture Mini' },
        { slug: 'gpt-6.2-sol', visibility: 'list', display_name: 'GPT-6.2 Sol' },
      ] });
    }
    assert.equal(url.href, 'https://api.openai.com/v1/responses');
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer renewed-access');
    assert.equal(options.redirect, 'error');
    const body = JSON.parse(options.body);
    assert.equal(body.store, false);
    assert.equal(body.stream, true);
    assert.equal(body.tools, undefined);
    if (body.reasoning) {
      const expectedModel = body.input[0].content === 'What can you help with?' ? 'gpt-6.3-astra' : 'gpt-6.2-sol';
      assert.equal(body.model, expectedModel);
      assert.deepEqual(body.reasoning, { effort: 'high' });
      const delta = { type: 'response.output_text.delta', delta: 'Some ' };
      const completed = { type: 'response.completed', response: { output: [{
        type: 'message', content: [{ type: 'output_text', text: 'Some ideas.' }],
      }] } };
      return new Response([delta, completed].map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''), {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }
    assert.ok(['fixture-mini', 'gpt-6.2-sol'].includes(body.model));
    assert.deepEqual(body.input, [{
      role: 'user',
      content: JSON.stringify({ draft, mode: 'chat', allowedEfforts: ['low', 'high'], history }),
    }]);
    const event = {
      type: 'response.completed',
      response: { model: body.model + '-2026-12-01', output: [{ type: 'message', content: [{
        type: 'output_text',
        text: '{"kind":"recommend","effort":"high","purpose":"Choose a plan.","work":"Compare the costs.","reason":"The decision has trade-offs."}',
      }] }] },
    };
    return new Response('data: ' + JSON.stringify(event) + '\n\n', {
      headers: { 'Content-Type': 'text/event-stream' },
    });
  });
  const statuses = [];
  const service = new ChatGptConnection(auth, () => statuses.push(service.snapshot().connectionStatus));
  assert.equal(await service.assess({ draft }, new AbortController().signal), null);
  await service.enable();
  assert.equal(service.snapshot().error, '');
  assert.deepEqual(statuses.filter(Boolean), ['Restoring ChatGPT session…', 'Complete ChatGPT sign-in in your browser…',
    'Verifying your ChatGPT sign-in…', 'Loading ChatGPT models…']);
  assert.equal(service.snapshot().model, 'Fixture Mini');
  assert.equal(service.snapshot().chatModelPreference, '');
  const input = { draft, mode: 'chat', allowedEfforts: ['low', 'high'], history };
  const results = await Promise.all([
    service.assess(input, new AbortController().signal),
    service.assess(input, new AbortController().signal),
  ]);
  assert.equal(refreshes, 1);
  assert.deepEqual(results.map(result => result.advice.effort), ['high', 'high']);
  assert.deepEqual(results.map(result => [result.requestedModel.id, result.responseModel]), [
    ['fixture-mini', 'fixture-mini-2026-12-01'],
    ['fixture-mini', 'fixture-mini-2026-12-01'],
  ]);
  assert.equal(service.selectAssessmentModel('gpt-6.2-sol'), true);
  const checked = await service.assess(input, new AbortController().signal);
  assert.equal(checked.contextTurns, 1);
  assert.deepEqual([checked.requestedModel.id, checked.responseModel], ['gpt-6.2-sol', 'gpt-6.2-sol-2026-12-01']);
  assert.ok(service.chatModel.efforts.includes('high'));
  const deltas = [];
  const reply = await service.reply(service.chatModel, [{ role: 'user', content: 'What can you help with?' }],
    'high', new AbortController().signal, delta => deltas.push(delta));
  assert.deepEqual(deltas, ['Some ']);
  assert.equal(reply, 'Some ideas.');
  assert.equal(service.selectAssessmentModel('fixture-mini'), true);
  assert.equal(service.selectChatModel('gpt-6.2-sol'), true);
  assert.equal(service.snapshot().chatModelPreference, 'gpt-6.2-sol');
  assert.equal(service.snapshot().modelId, 'fixture-mini');
  const solReply = await service.reply(service.chatModel, [{ role: 'user', content: 'Reply using the selected model.' }],
    'high', new AbortController().signal);
  assert.equal(solReply, 'Some ideas.');
  assert.equal(service.selectChatModel(''), true);
  assert.equal(service.snapshot().chatModelPreference, '');
  assert.equal(service.chatModel.id, 'gpt-6.3-astra');
  assert.equal(service.snapshot().modelId, 'fixture-mini');
  service.disable();
  assert.equal(await service.assess(input, new AbortController().signal), null);
});

test('sign-out revokes the renewable session and clears tokens even if revocation fails', async t => {
  const storagePath = await mkdtemp(join(tmpdir(), 'conatus-out-'));
  t.after(() => rm(storagePath, { recursive: true, force: true }));
  let saved;
  const auth = new ChatGptAuth({ storagePath, secrets: {
    onDidChange: () => assert.fail(),
    async get() { return saved; },
    async store(key, value) { saved = value; },
  } });
  let status;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).endsWith('openid-configuration')) {
      return Response.json({ issuer: 'https://auth.openai.com', revocation_endpoint: 'https://auth.openai.com/revoke' });
    }
    requests.push(Object.fromEntries(options.body));
    return new Response(null, { status });
  });
  for (status of [200, 503]) {
    saved = JSON.stringify({ clientId: 'client', subject: 'subject', refreshToken: 'refresh', accessToken: 'access', idToken: 'id' });
    assert.equal(await auth.signOut(), status === 200);
    assert.deepEqual(JSON.parse(saved), { clientId: 'client', subject: 'subject' });
  }
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[0], { token: 'refresh', token_type_hint: 'refresh_token', client_id: 'client' });
});

test('the extension adopts its existing registration and a fresh CLI reuses it without stored tokens', async t => {
  const storagePath = await mkdtemp(join(tmpdir(), 'conatus-shared-auth-'));
  t.after(() => rm(storagePath, {recursive:true,force:true}));
  const hostId = 'urn:uuid:existing-host';
  const profile = {clientId:'oaiapp_existing',subject:'existing-account',
    scopes:'chatgpt.tokens.use.direct',refreshToken:'fixture-refresh',accessToken:'fixture-access',
    idToken:'fixture-id',expiresAt:Date.now()+3600000};
  const saved = new Map([[hostKey,hostId],[sessionKey,JSON.stringify(profile)]]);
  const extension = sharedChatGptAuth({storagePath,secrets:{
    async get(key) { return saved.get(key); },
    async store(key,value) { saved.set(key,value); },
    async delete(key) { saved.delete(key); },
    onDidChange() { return {dispose() {}}; },
  }});
  const signal = new AbortController().signal;
  assert.deepEqual(await extension.current(signal),profile);
  const registration = await readFile(join(storagePath,'registration.json'),'utf8');
  assert.deepEqual(JSON.parse(registration),{hostId,clientId:profile.clientId,subject:profile.subject});
  assert.doesNotMatch(registration,/fixture-(?:refresh|access|id)/);
  let visits = 0;
  const cli = sharedChatGptAuth({storagePath,allowRegistration:false,async openExternal(value) {
    visits++;
    const query = new URL(value).searchParams;
    assert.equal(query.get('client_id'),profile.clientId);
    assert.equal(query.get('ext_agent_host_id'),hostId);
    assert.equal(query.has('agent_name_hint'),false);
    assert.equal(query.has('id_token_hint'),false);
    throw Error('Stop before browser navigation.');
  }});
  assert.equal(await cli.current(signal),undefined);
  await assert.rejects(cli.signIn(signal),/Stop before browser navigation/);
  assert.equal(visits,1);
  assert.equal(await adoptRegistration({hostId,clientId:'oaiapp_other'},storagePath),false);
  assert.equal(await readFile(join(storagePath,'registration.json'),'utf8'),registration);
});

test('a normal CLI sign-in without a saved registration stops before opening the browser', async t => {
  const storagePath = await mkdtemp(join(tmpdir(), 'conatus-no-registration-'));
  t.after(() => rm(storagePath, {recursive:true,force:true}));
  const cli = sharedChatGptAuth({storagePath,allowRegistration:false,
    async openExternal() { assert.fail('Unexpected first-time registration.'); }});
  await assert.rejects(cli.signIn(new AbortController().signal),/No saved Conatus ChatGPT registration/);
  await assert.rejects(readFile(join(storagePath,'registration.json')), {code:'ENOENT'});
});

test('an assessment ignores unsupported effort and requires a completed response', async () => {
  const input = { draft: 'Draft an outline.', mode: 'codex', allowedEfforts: ['low'] };
  const signal = new AbortController().signal;
  const client = {
    responses: {
      async *create() {
        yield {
          type: 'response.completed',
          response: { output: [{ type: 'message', content: [{
            type: 'output_text',
            text: '{"kind":"recommend","effort":"high","purpose":"Outline.","work":"Draft.","reason":"Short."}',
          }] }] },
        };
      },
    },
  };
  assert.deepEqual(await requestAdvice(client, 'sample', input, signal), {
    advice: null, outcome: 'unsupported-effort', modelId: '',
  });
  const reports = [];
  const incomplete = {responses:{async *create() {
    yield {type:'response.incomplete',response:{usage:{
      input_tokens:80,input_tokens_details:{cached_tokens:0},output_tokens:20,
      output_tokens_details:{reasoning_tokens:14},total_tokens:100,
    }}};
  }}};
  await assert.rejects(requestAdvice(incomplete, 'sample', {...input,onUsage:usage => reports.push(usage)}, signal), /could not finish/);
  assert.deepEqual(reports,[{input:80,cached:0,output:20,reasoning:14,total:100}]);
});

test('the Pong build proposal is checked against the available Codex task model', async () => {
  const draft = [
    '# Build proposal: Pong — One More Round',
    'Build a browser-based Pong game with two-player local versus, a full match flow and instant rematches.',
    '## Technical approach',
    '- Use TypeScript, Vite and Canvas 2D. Separate fixed-timestep simulation, input and rendering.',
    '- Vary the bounce angle with paddle contact. Cap the ball speed and test for tunnelling at that speed.',
    '## Acceptance criteria',
    '- Verify keyboard controls, pause on tab switch and consistent physics across display refresh rates.',
    '- Run Vitest and verify the production build works on static hosting.',
    '## Later milestones',
    'Defer solo challenges and online versus.',
  ].join('\n');
  const target = resolveModel({ model: 'gpt-6.2-sol', model_reasoning_effort: 'medium' }, [{
    id: 'gpt-5.5', model: 'gpt-5.5', isDefault: true, defaultReasoningEffort: 'medium',
    supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'].map(reasoningEffort => ({ reasoningEffort })),
  }], 'chatgpt');
  const client = { responses: { async *create({ input }) {
    const request = JSON.parse(input[0].content);
    assert.deepEqual(request, { draft, mode: 'codex', allowedEfforts: ['low', 'medium', 'high', 'xhigh'], history: [] });
    const text = JSON.stringify({
      kind: 'recommend', effort: 'high',
      purpose: 'Deliver a playable local two-player match.',
      work: 'Implement the physics, keyboard controls and match flow, then verify the regression cases.',
      reason: 'The match involves coordinating several components and testing physics edge cases.',
    });
    yield {
      type: 'response.completed',
      response: { output: [{ type: 'message', content: [{ type: 'output_text', text }] }] },
    };
  } } };
  const result = await requestAdvice(client, 'gpt-6.2-sol',
    { draft, mode: 'codex', allowedEfforts: target.efforts }, new AbortController().signal);
  assert.equal(result.outcome, 'recommendation');
  assert.ok(result.advice && 'effort' in result.advice);
  assert.equal(result.advice.effort, 'high');
  assert.equal(target.defaultEffort, 'medium');
});

test('a malformed assessment is distinct from a completed check with no suggestion', async () => {
  let text = 'I can help with that.';
  const client = { responses: { async *create() {
    yield {
      type: 'response.completed',
      response: { output: [{ type: 'message', content: [{ type: 'output_text', text }] }] },
    };
  } } };
  const input = { draft: 'Fix the sentence.', mode: 'chat', allowedEfforts: ['low'] };
  const signal = new AbortController().signal;
  await assert.rejects(requestAdvice(client, 'test', input, signal), { code: 'invalid-assessment' });
  text = '{"kind":"none"}';
  assert.equal((await requestAdvice(client, 'test', input, signal)).outcome, 'no-suggestion');
});

test('checking model choices follow the account catalogue and discard results from an earlier model', async t => {
  const auth = { async current() { return { accessToken: 'fixture' }; } };
  const controller = new AbortController();
  /** @type {(() => void) | undefined} */
  let finishPrevious;
  let startPrevious;
  const started = new Promise(resolve => { startPrevious = resolve; });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (new URL(url).pathname === '/v1/models') {
      return Response.json({ models: [
        { slug: 'chat', display_name: 'Chat', visibility: 'list' },
        { slug: 'test-mini', display_name: 'Test Mini', visibility: 'list' },
        { slug: 'test-reviewer', display_name: 'Test Reviewer', visibility: 'list' },
        { slug: 'hidden', visibility: 'hidden' },
      ] });
    }
    const { model } = JSON.parse(options.body);
    if (model === 'test-mini') {
      await new Promise(resolve => {
        finishPrevious = () => resolve(undefined);
        startPrevious();
      });
    } else assert.equal(model, 'test-reviewer');
    const event = {
      type: 'response.completed',
      response: { model, output: [{ type: 'message', content: [{
        type: 'output_text', text: JSON.stringify({ kind: 'clarify', question: model + '?' }),
      }] }] },
    };
    return new Response('data: ' + JSON.stringify(event) + '\n\n');
  });
  const connection = new ChatGptConnection(auth, () => {}, { assessmentModelPreference: 'unavailable-model' });
  await connection.enable();
  assert.equal(connection.snapshot().modelPreference, '');
  assert.equal(connection.snapshot().modelId, 'test-mini');
  assert.deepEqual(connection.snapshot().modelOptions.map(model => model.id), ['chat', 'test-mini', 'test-reviewer']);
  const input = { draft: 'Improve the plan.', mode: 'chat', allowedEfforts: [] };
  const previous = connection.assess(input, controller.signal);
  await started;
  assert.equal(connection.selectAssessmentModel('hidden'), false);
  assert.equal(connection.selectAssessmentModel('test-reviewer'), true);
  assert.ok(finishPrevious);
  finishPrevious();
  assert.equal(await previous, null);
  const result = await connection.assess(input, controller.signal);
  assert.equal(result.advice.question, 'test-reviewer?');
  assert.equal(result.responseModel, 'test-reviewer');
  assert.equal(connection.chatModel.id, 'chat');
  assert.equal(connection.selectAssessmentModel(''), true);
  assert.equal(connection.snapshot().modelId, 'test-mini');

  const restored = new ChatGptConnection(auth, () => {}, {
    assessmentModelPreference: 'test-reviewer', chatModelPreference: 'test-mini',
  });
  await restored.enable();
  assert.equal(restored.snapshot().modelId, 'test-reviewer');
  assert.equal(restored.snapshot().chatModel.id, 'test-mini');
});

test('an Apple Effort Check can recommend a supported level for a GPT-5.6 Luna automatic Guide review', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({models:[
    {slug:'gpt-5.6-luna', display_name:'GPT-5.6 Luna', visibility:'list'},
  ]}));
  const connection = new ChatGptConnection({current:async () => ({accessToken:'fixture'})}, () => {});
  await connection.connect(false);
  const chat = {connection, entries:[], access:{web:true, files:false}};
  const review = new GuideReview(chat, () => ({provider:'apple', assess:async ({allowedEfforts}) => {
    assert.deepEqual(allowedEfforts, ['none', 'low', 'medium', 'high', 'xhigh', 'max']);
    return parseAdvice(JSON.stringify({kind:'recommend', effort:'medium', purpose:'Verify retry behaviour.',
      work:'Compare the implementation and test evidence to the goal.', reason:'The check is bounded.'}), allowedEfforts);
  }}));
  const choice = await review.assess({id:'goal', goal:'Handle temporary failures', adaptive:true, effort:'low'},
    {draft:'Add retry limits'}, 'Retry limit tests passed.', new AbortController().signal);
  assert.equal(choice?.effort, 'medium');
  assert.equal(choice?.recommendation, 'medium');
  assert.equal(choice?.fallback, false);
});

test('a stalled session restore times out and a retry ignores its late result', async t => {
  const deadline = new AbortController();
  const timeout = t.mock.method(AbortSignal, 'timeout', () => new AbortController().signal);
  timeout.mock.mockImplementationOnce(() => deadline.signal);
  const stalled = { finish: (profile) => {} };
  const pending = new Promise(resolve => { stalled.finish = resolve; });
  let restores = 0;
  const auth = {
    current: async () => ++restores === 1 ? pending : undefined,
    signIn: async () => ({accessToken:'new-session'}),
  };
  const statuses = [];
  const service = new ChatGptConnection(auth, () => statuses.push(service.snapshot().connectionStatus));
  const models = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({models:[{slug:'fixture', visibility:'list'}]}));

  const attempt = service.connect(false);
  assert.equal(service.snapshot().connecting, true);
  assert.equal(service.snapshot().connectionStatus, 'Restoring ChatGPT session…');
  await new Promise(setImmediate);
  deadline.abort(new DOMException('Timed out', 'TimeoutError'));
  await attempt;
  assert.equal(service.snapshot().connecting, false);
  assert.match(service.snapshot().error, /Restoring the ChatGPT session timed out/);

  await service.connect();
  assert.equal(service.snapshot().chatModel.id, 'fixture');
  assert.equal(service.snapshot().error, '');
  assert.deepEqual(statuses.slice(-4), ['Restoring ChatGPT session…',
    'Complete ChatGPT sign-in in your browser…', 'Loading ChatGPT models…', '']);
  stalled.finish({accessToken:'old-session'});
  await new Promise(setImmediate);
  assert.equal(models.mock.callCount(), 1);
});

test('Chat stays active beyond two minutes and times out after two silent minutes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const service = new ChatGptConnection({ current: async () => ({ accessToken: 'fixture' }) }, () => {});
  /** @type {ReadableStreamDefaultController | undefined} */
  let stream;
  /** @type {AbortSignal | undefined} */
  let signal;
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    signal = options.signal;
    return new Response(new ReadableStream({
      start(controller) {
        stream = controller;
        options.signal.addEventListener('abort', () => controller.error(options.signal.reason));
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const deltas = [];
  const reply = service.reply({ id: 'model' }, [], 'high', new AbortController().signal, d => deltas.push(d));
  await new Promise(setImmediate);
  for (const delta of ['one', 'two']) {
    t.mock.timers.tick(90000);
    assert.ok(stream);
    stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({ type: 'response.output_text.delta', delta }) + '\n\n'));
    await new Promise(setImmediate);
  }
  assert.deepEqual(deltas, ['one', 'two']);
  t.mock.timers.tick(119999);
  assert.ok(signal);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  await assert.rejects(reply, { name: 'TimeoutError' });
});

test('Chat response length guides prose independently of reasoning effort', async () => {
  const service = new ChatGptConnection({}, () => {});
  /** @type {{instructions:string, reasoning:{effort:string}} | undefined} */
  let body;
  service.withClient = (signal, timeout, run) => run({responses:{async *create(params) {
    body = params;
    yield {type:'response.completed',response:{output:[]}};
  }}}, signal);
  for (const [style, expected] of /** @type {const} */ ([[undefined,/concise by default/],['concise',/shortest useful/],['detailed',/in depth/]])) {
    if (style) service.responseLength = style;
    await service.reply({id:'fixture'}, [], 'high', new AbortController().signal);
    assert.ok(body);
    assert.match(body.instructions, expected);
    assert.match(body.instructions, /fenced mermaid block/);
    assert.doesNotMatch(body.instructions, /Plan title: .*\nGoal: /);
    assert.equal(body.reasoning.effort, 'high');
  }
  await service.reply({id:'fixture'}, [], 'high', new AbortController().signal, undefined, undefined, undefined, undefined, 'concise');
  assert.match(body?.instructions ?? '', /shortest useful/);
  assert.equal(body?.reasoning.effort, 'high');
  assert.equal(service.responseLength, 'detailed');
  await service.reply({id:'fixture'}, [], 'high', new AbortController().signal, undefined, undefined, undefined, {});
  assert.ok(body);
  assert.match(body.instructions,/reviewing completed Work/);
  assert.doesNotMatch(body.instructions,/Plan title:|in depth|fenced mermaid block/);
  assert.equal(body.reasoning.effort,'high');
});

test('Guide passes pasted images as Responses API image inputs', async () => {
  const service = new ChatGptConnection({}, () => {});
  const image_url = 'data:image/png;base64,iVBORw0KGgo=';
  service.withClient = (signal, timeout, run) => run({responses:{async *create(params) {
    assert.deepEqual(params.input, [
      {role:'user', content:[{type:'input_text', text:'Explain this'}, {type:'input_image', image_url, detail:'auto'}]},
    ]);
    yield {type:'response.completed',response:{output:[]}};
  }}}, signal);
  await service.reply({id:'fixture'}, [{role:'user', content:'Explain this', imageUrls:[image_url]}],
    'high', new AbortController().signal);
});

test('Guide and Work use distinct Luna and Sol starting points', () => {
  const {assessmentInstructions} = require('../src/providers/model-assessment.cjs');
  const models = {targetModel:'gpt-6-luna', candidateModels:[{id:'gpt-6.2-sol'}, {id:'gpt-6-luna'}]};
  const guide = assessmentInstructions({...models, mode:'chat'});
  const work = assessmentInstructions({...models, mode:'codex'});
  assert.match(guide, /Low suits small edits/);
  assert.doesNotMatch(guide, /Start at High|defaultEffort/);
  assert.match(work, /gpt-6-luna: .*Start at High/);
  assert.match(work, /gpt-6.2-sol: .*defaultEffort/);
  assert.doesNotMatch(work, /Low suits small edits/);
  assert.match(guide, /latency-critical/);
  assert.match(guide, /evaluation evidence/);
  assert.match(guide, /Compare Max with xhigh/);
});

test('Automatic prefers Terra at Medium, respects manual choices and falls back to Luna', async t => {
  const luna = {slug:'gpt-6-luna',visibility:'list'};
  const terra = {slug:'gpt-6.1-terra',visibility:'list'};
  let models = [luna,terra];
  t.mock.method(globalThis,'fetch',async () => Response.json({models}));
  const connection = new ChatGptConnection({current:async () => ({accessToken:'fixture'})}, () => {});
  await connection.enable();
  assert.equal(connection.snapshot().modelId,terra.slug);
  assert.equal(connection.chatModel.id,luna.slug);
  const client = {responses:{async *create(params) {
    assert.equal(params.reasoning.effort,'medium');
    yield {type:'response.completed',response:{model:terra.slug,output:[{type:'message',content:[
      {type:'output_text',text:'{"kind":"none"}'},
    ]}]}};
  }}};
  await requestAdvice(client,terra.slug,{draft:'A draft',mode:'chat',allowedEfforts:['low']},new AbortController().signal);
  connection.selectAssessmentModel(luna.slug);
  await connection.refreshModelList();
  assert.equal(connection.snapshot().modelId,luna.slug);
  connection.selectAssessmentModel('');
  models = [luna];
  await connection.refreshModelList();
  assert.equal(connection.snapshot().modelId,luna.slug);
});
