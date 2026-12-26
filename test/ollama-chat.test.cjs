const {test} = require('node:test');
const assert = require('node:assert/strict');
const {localChatModel, replyLocal} = require('../src/providers/ollama-chat.cjs');
const {Research} = require('../src/workspace/research.cjs');
const {CodexSession} = require('../src/codex/codex-session.cjs');
const {ChatSession} = require('../src/conversations/chat-session.cjs');
const {qwenProfiles} = require('../src/providers/local-routing.cjs');

const tag = 'example:local';
const info = {capabilities:['completion','tools'], thinking:{values:[false,'low','high'],default:'high'}};

test('local Guide uses the selected Gemma tag and its native boolean thinking control', async t => {
  const signal = new AbortController().signal;
  const originalTag = 'gemma4:12b';
  const alternateTag = 'gemma4:64k';
  const show = {
    capabilities:['completion','tools','vision'],
    details:{family:'gemma4',parameter_size:'26.2B'},
    parameters:'num_ctx                        65536',
    thinking:{values:[false,true],default:true},
  };
  const calls = [];
  let supported = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    if (url.endsWith('/show')) return Response.json(supported ? show : {...show, thinking:{values:[true],default:true}});
    calls.push([body.model,body.think]);
    return Response.json({message:{content:'Test reply'},done:true});
  });
  const original = await localChatModel(originalTag, signal);
  const alternate = await localChatModel(alternateTag, signal);
  assert.deepEqual(alternate.efforts, ['off','on']);
  assert.equal(alternate.defaultEffort, 'on');
  assert.equal(alternate.profile, 'gemma4-26b');
  assert.equal(alternate.configuredContext, 65536);
  const chat = new ChatSession({local:original,chatModel:original,models:[alternate],reply:replyLocal}, () => {});
  assert.equal(chat.send('Rewrite this sentence.', 'off', undefined, undefined, {modelId:alternate.id}), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [[alternateTag,false]]);
  assert.equal(chat.entries[0].ollama, alternateTag);
  assert.equal(chat.connection.chatModel.id, original.id);
  assert.equal(await replyLocal(alternate, [], 'on', signal, () => {}, undefined, 'balanced', undefined, undefined), 'Test reply');
  assert.deepEqual(calls.at(-1), [alternateTag,true]);
  supported = false;
  await assert.rejects(replyLocal(alternate, [], 'off', signal, () => {}, undefined, 'balanced', undefined, undefined),
    {code:'ollama_unsupported_effort'});
  assert.equal(calls.length, 2);
});

test('Ollama Guide requires vision and sends image bytes to its local model', async t => {
  const signal = new AbortController().signal;
  let vision = false;
  t.mock.method(global, 'fetch', async (url, options) => {
    if (url.endsWith('/show')) return Response.json(vision ? {...info, capabilities:[...info.capabilities, 'vision']} : info);
    assert.ok(vision);
    assert.deepEqual(JSON.parse(options.body).messages.at(-1), {role:'user', content:'', images:['iVBORw0KGgo=']});
    return Response.json({message:{content:'A screenshot'}, done:true});
  });
  const model = await localChatModel(tag, signal);
  const history = [{role:'user', content:'', imageUrls:['data:image/png;base64,iVBORw0KGgo=']}];
  const reply = () => replyLocal(model, history, 'low', signal, () => {}, undefined, 'balanced');
  await assert.rejects(reply, {code:'ollama_no_vision'});
  vision = true;
  assert.equal(await reply(), 'A screenshot');
});

test('local Chat streams selected effort, restricts tools and rechecks each round', async t => {
  const signal = new AbortController().signal;
  const requests = [];
  let calls = 0;
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error');
    const body = JSON.parse(options.body);
    assert.equal(body.model, tag);
    requests.push(url);
    if (url.endsWith('/show')) return Response.json(info);
    assert.equal(body.think,'low');
    assert.doesNotMatch(body.messages[0].content, /Plan title: .*\nGoal: /);
    assert.deepEqual(body.tools.map(tool => tool.function.name), ['local_time']);
    if (!calls++) return Response.json({message:{tool_calls:[{function:{name:'local_time',arguments:{}}}]},done:true,
      prompt_eval_count:20,prompt_eval_cached_count:0,eval_count:4});
    assert.equal(body.messages.at(-1).role,'tool');
    return new Response('{"message":{"content":"A"}}\n' +
      '{"message":{"content":"B"},"done":true,"prompt_eval_count":29,"prompt_eval_cached_count":20,"eval_count":2}\n');
  });
  const model = await localChatModel(tag, signal);
  assert.deepEqual(model.efforts,['low','high']);
  const research = new Research({web:true,files:false},undefined,()=>true,()=>{});
  const chunks = [];
  const usage = [];
  assert.equal(await replyLocal(model, [], 'low',signal,d => chunks.push(d), research,'balanced',u => usage.push(u)), 'AB');
  assert.deepEqual(chunks,['A','B']);
  assert.deepEqual(usage,[{input:20,cached:0,output:4,total:24},{input:29,cached:20,output:2,total:31}]);
  assert.deepEqual(requests,['show','show','chat','show','chat'].map(path=>'http://127.0.0.1:11434/api/'+path));
});

test('an invalid local goal review gets only one structured retry', async t => {
  const {reviewReply} = require('../src/workflow/workflow-review.cjs');
  const review = reviewReply();
  const invalid = JSON.stringify({decision:'propose',review:'Ready.',instructions:''});
  let replies = 0;
  t.mock.method(globalThis,'fetch',async (url, options) => {
    if (url.endsWith('/show')) return Response.json(info);
    const body = JSON.parse(options.body);
    assert.deepEqual(body.format,review.format);
    assert.deepEqual(body.tools,[]);
    if (++replies === 2) assert.match(body.messages.at(-1).content,/Instructions are required for this decision/);
    return Response.json({message:{content:invalid},done:true});
  });
  const signal = new AbortController().signal;
  assert.equal(await replyLocal({tag},[],'low',signal,()=>{},undefined,'balanced',undefined,review),invalid);
  assert.equal(replies,2);
  assert.match(review.issue(invalid),/Instructions are required for this decision/);
});

test('a tag redirected to cloud blocks Chat and Codex before dispatch', async t => {
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url,'http://127.0.0.1:11434/api/show');
    assert.deepEqual(JSON.parse(options.body), {model:tag});
    return Response.json({...info,remote_host:'cloud'});
  });
  await assert.rejects(replyLocal({tag},[{role:'user',content:'private'}],'',new AbortController().signal,()=>{}), /local completion/);
  const session = new CodexSession({onChange(){},canUseWorkspace:()=>true});
  session.ollama = tag;
  session.model = {id:tag,efforts:[]};
  assert.ok(session.send('private',''));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(session.entries[0].status,'failed');
  assert.match(session.entries[0].error,/local completion/);
  assert.equal(session.threadId,undefined);
});

test('automatic Guide preflight names the affected tag and preserves the selected effort', async t => {
  const profile = qwenProfiles.research;
  /** @type {[Response, string, RegExp][]} */
  const expected = [
    [new Response('private backend error',{status:404}), 'ollama_missing_model', /Restore the tag/],
    [Response.json({...info,remote_model:'private cloud model'}), 'ollama_non_local', /local completion model/],
    [Response.json({...info,capabilities:['completion']}), 'ollama_no_tools', /turn off Web search/],
    [Response.json({...info,thinking:{values:['high']}}), 'ollama_unsupported_effort', /Choose a supported effort/],
  ];
  const checked = [];
  t.mock.method(global,'fetch',async (url, options) => {
    assert.equal(url,'http://127.0.0.1:11434/api/show');
    const {model} = JSON.parse(options.body);
    checked.push(model);
    return model === qwenProfiles.guide ? Response.json(info) : expected[checked.length - 2][0];
  });
  const selected = {...await localChatModel(qwenProfiles.guide, new AbortController().signal),automatic:true};
  const failures = [];
  const chat = new ChatSession({chatModel:selected,local:selected,reply:replyLocal}, () => {}, undefined,
    (_reason, _attempt, details) => failures.push(details));
  chat.setAccess({web:true});
  for (const [_response, code, recovery] of expected) {
    assert.ok(chat.send('Search the web for Ollama releases.','low'));
    await new Promise(setImmediate);
    const entry = chat.entries.at(-1);
    assert.equal(entry.status,'failed');
    assert.equal(entry.ollama,profile);
    assert.equal(entry.effort,'low');
    assert.ok(entry.error.includes(profile));
    assert.match(entry.error,recovery);
    assert.doesNotMatch(entry.error,/private/i);
    assert.deepEqual(failures.at(-1),{code});
  }
  assert.deepEqual(checked,[qwenProfiles.guide,profile,profile,profile,profile]);
});

test('fixed Ollama selection still sends an explicit public prompt to the selected model only', async t => {
  const calls = [];
  t.mock.method(global,'fetch',async (url, options) => {
    const request = JSON.parse(options.body);
    assert.equal(request.model,tag);
    calls.push(url);
    if (url.endsWith('/show')) return Response.json({...info,capabilities:['completion']});
    assert.equal(url,'http://127.0.0.1:11434/api/chat');
    assert.equal(request.think,'low');
    assert.deepEqual(request.tools,[]);
    return Response.json({message:{content:'Local answer'},done:true});
  });
  const model = await localChatModel(tag, new AbortController().signal);
  const chat = new ChatSession({chatModel:model,local:model,reply:replyLocal}, () => {});
  chat.setAccess({web:true});
  assert.ok(chat.send('Search the web for Ollama releases.','low'));
  await new Promise(setImmediate);
  assert.equal(chat.entries.at(-1).reply,'Local answer');
  assert.equal(calls.length,3);
});

test('Work stops before thread creation if the selected Code tag loses tools', async t => {
  t.mock.method(global,'fetch',async (url, options) => {
    assert.equal(url,'http://127.0.0.1:11434/api/show');
    assert.deepEqual(JSON.parse(options.body),{model:qwenProfiles.code});
    return Response.json({...info,capabilities:['completion']});
  });
  const logs = [];
  const session = new CodexSession({onChange(){},canUseWorkspace:()=>true,
    log:(event,details) => logs.push({event,...details})});
  session.ollama = qwenProfiles.code;
  session.model = {id:qwenProfiles.code,efforts:[]};
  session.server = {request:assert.fail};
  assert.ok(session.send('Synthetic task',''));
  await new Promise(setImmediate);
  assert.equal(session.entries[0].status,'failed');
  assert.match(session.entries[0].error,/qwen4-code:64k.*tool support/);
  assert.equal(session.threadId,undefined);
  assert.deepEqual(logs,[{event:'Ollama Work finished',profile:qwenProfiles.code,status:'failed',dispatched:false}]);
});

test('local Codex rejects an unexpected endpoint, provider or model', async () => {
  const session = new CodexSession({onChange(){}});
  session.ollama = tag;
  session.server = {request:async () => ({config:{model:tag,model_provider:'conatus_ollama',
    model_providers:{conatus_ollama:{base_url:'https://example.com'}}}})};
  await assert.rejects(session.refresh(),/local Ollama endpoint/);
  assert.throws(()=>session.checkProvider({model:tag,modelProvider:'openai'}));
  assert.throws(()=>session.checkProvider({model:'different',modelProvider:'conatus_ollama'}));
  session.checkProvider({model:tag,modelProvider:'conatus_ollama'});
});

test('Ollama never enables Chat web access, even with saved permissions', () => {
  const chat = new ChatSession({local:{tag}},()=>{});
  chat.preferences = () => ({web:true});
  chat.resetAccess('test');
  assert.equal(chat.access.web,false);
  chat.setAccess({web:true});
  assert.equal(chat.access.web,false);
});

test('automatic Guide routing uses the role tag and opts in to public search separately', async () => {
  const {qwenProfiles, workProfile} = require('../src/providers/local-routing.cjs');
  const selected = {tag:qwenProfiles.guide, id:'ollama/' + qwenProfiles.guide, automatic:true, efforts:['low']};
  const requests = [];
  const chat = new ChatSession({
    local:selected, chatModel:selected,
    async reply(model, _history, effort, _signal, _delta, research) {
      requests.push([model.tag, effort, research?.localSearchDraft]);
      return 'Done.';
    },
  }, () => {});
  const send = async (draft, attachment, options) => {
    assert.ok(chat.send(draft,'low',attachment,undefined,options));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(chat.entries.at(-1).status, 'completed');
  };
  chat.resetAccess('test');
  assert.equal(chat.access.web,false);
  assert.equal(workProfile(selected),qwenProfiles.code);
  await send('Explain this idea');
  await send('Search the web for the latest Ollama release');
  assert.ok(chat.setAccess({web:true}));
  await send('Search the web for the latest Ollama release');
  await send('Debug this stack trace');
  await send('Review this patch');
  await send('Inspect local changes', undefined, {reviewPrompt:'Review the result'});
  await send('Search the web for the latest Ollama release', {text:'internal'});
  assert.deepEqual(requests, [
    [qwenProfiles.guide,'low',undefined],
    [qwenProfiles.research,'low',undefined],
    [qwenProfiles.research,'low','Search the web for the latest Ollama release'],
    [qwenProfiles.code,'low',undefined],
    [qwenProfiles.review,'low',undefined],
    [qwenProfiles.review,'low',undefined],
    [qwenProfiles.research,'low',undefined],
  ]);
  assert.deepEqual(chat.entries.map(entry => entry.ollama), requests.map(([model]) => model));
});

test('SearXNG gets only a public query, never history or workspace evidence', async t => {
  const refs = [], chunks = [];
  const research = new Research({web:true,files:true},undefined,()=>true,ref=>refs.push(ref));
  research.localSearchDraft = 'Search the web for Ollama release notes';
  const metadata = {url:'https://example.org/release',title:'Release'};
  const privateContext = [
    {role:'user',content:'HISTORY_MARKER'},
    {role:'assistant',content:'ATTACHMENT_MARKER'},
    {role:'tool',tool_name:'read',content:'WORKSPACE_MARKER'},
    {role:'tool',tool_name:'local_time',content:'CLOCK_MARKER'},
  ];
  let rounds = 0, lookups = 0;
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error');
    if (url === 'http://127.0.0.1:8888/search') {
      lookups++;
      assert.equal(options.method,'POST');
      assert.deepEqual([...options.body], [['q','Ollama release notes'], ['format','json']]);
      assert.doesNotMatch(options.body.toString(), /_MARKER/);
      return Response.json({results:[
        {...metadata,content:'Release notes'}, {url:'https://EXAMPLE.org:443/release#duplicate'},
        {url:'file:///private'}, {url:'https://user:password@example.org/'}, {url:'not a link'},
      ]});
    }
    if (url.endsWith('/show')) return Response.json(info);
    const body = JSON.parse(options.body);
    if (!rounds++) {
      assert.deepEqual(body.tools.map(tool => tool.function.name), ['lookup_web']);
      assert.equal(body.messages.length,2);
      assert.equal(body.messages[0].role,'system');
      assert.deepEqual(body.messages[1],{role:'user',content:research.localSearchDraft});
      assert.doesNotMatch(JSON.stringify(body.messages), /_MARKER|local_time|workspace/);
      return Response.json({message:{content:'Planning', tool_calls:[{function:{name:'lookup_web',arguments:{query:'Ollama release notes'}}}]},done:true});
    }
    assert.deepEqual(body.messages.slice(1, 5), privateContext);
    assert.deepEqual(body.tools.map(tool => tool.function.name), ['local_time','project','list','search','read']);
    assert.match(body.messages.at(-1).content, /https:\/\/example\.org\/release/);
    return Response.json({message:{content:'Answer'},done:true});
  });
  const answer = await replyLocal({tag:qwenProfiles.research}, [...privateContext,
    {role:'user',content:research.localSearchDraft}], 'low', new AbortController().signal, d => chunks.push(d), research,'balanced');
  assert.equal(answer,'Answer');
  assert.deepEqual(chunks,['Answer']);
  assert.deepEqual(refs,[metadata]);
  assert.equal(lookups,1);
});

test('Conatus lookup diagnostics contain outcomes and exclude model and workspace content', async t => {
  const logs = [];
  const selected = {tag:qwenProfiles.guide,id:'ollama/' + qwenProfiles.guide,automatic:true,efforts:['low']};
  const chat = new ChatSession({local:selected,chatModel:selected,reply:replyLocal}, () => {}, undefined,
    (reason,attempt,details) => logs.push({reason,attempt,...details}),
    (event,details) => logs.push({event,...details}));
  chat.workspace = () => '/ROOT_MARKER';
  t.mock.method(Research.prototype,'text',async file => {
    assert.equal(file,'PATH_MARKER');
    return ['WORKSPACE_MARKER'];
  });
  const tool = (name, args) =>
    Response.json({message:{tool_calls:[{function:{name,arguments:args}}]},done:true});
  let rounds = 0;
  t.mock.method(global,'fetch',async (url, options) => {
    if (url === 'http://127.0.0.1:8888/search') {
      assert.equal(options.body.get('q'),'QUERY_MARKER');
      return Response.json({results:[{url:'https://example.org/URL_MARKER',title:'TITLE_MARKER',content:'SNIPPET_MARKER'}]});
    }
    if (url.endsWith('/show')) return Response.json(info);
    assert.equal(url,'http://127.0.0.1:11434/api/chat');
    const request = JSON.parse(options.body);
    if (rounds++ === 0) return tool('lookup_web',{query:'QUERY_MARKER'});
    if (rounds === 2) {
      for (const marker of ['PROMPT_MARKER','SNIPPET_MARKER','TITLE_MARKER']) assert.match(JSON.stringify(request.messages),new RegExp(marker));
      return tool('read',{path:'PATH_MARKER',line:1});
    }
    assert.match(request.messages.at(-1).content,/WORKSPACE_MARKER/);
    return Response.json({error:'SERVER_ERROR_MARKER'});
  });
  assert.ok(chat.setAccess({web:true,files:true,root:'/ROOT_MARKER'}));
  assert.ok(chat.send('Search the web for PROMPT_MARKER.','low'));
  await new Promise(setImmediate);
  assert.equal(chat.entries.at(-1).status,'failed');
  assert.deepEqual(logs.at(-1),{
    event:'Chat reply finished',attempt:1,status:'failed',toolCalls:2,elapsedMs:logs.at(-1).elapsedMs,
    profile:qwenProfiles.research,searchDecision:'allowed',lookups:1,searchOutcome:'completed',
  });
  assert.doesNotMatch(JSON.stringify(logs),/_MARKER/);
});

test('Guide distinguishes empty and unavailable SearXNG responses', async t => {
  const draft = 'Search the web for Ollama release notes';
  const selected = {tag:qwenProfiles.guide,id:'ollama/' + qwenProfiles.guide,automatic:true,efforts:['low']};
  /** @type {[string, () => Response, 'empty' | 'unavailable'][]} */
  const cases = [
    ['empty', () => Response.json({results:[]}), 'empty'],
    ['only invalid links', () => Response.json({results:[null,{url:'file:///tmp/result'}]}), 'empty'],
    ['invalid JSON', () => new Response('{'), 'unavailable'],
    ['invalid shape', () => Response.json({results:'private backend content'}), 'unavailable'],
    ['oversized response', () => new Response(' '.repeat(1024 * 1024 + 1)), 'unavailable'],
    ['HTTP error', () => new Response(null,{status:403}), 'unavailable'],
    ['timed out', () => Response.json({results:[{url:'https://example.org/late'}]}), 'unavailable'],
  ];
  for (const [label, getResponse, outcome] of cases) {
    await t.test(label, async t => {
      let lookups = 0, finalAnswers = 0;
      const timeout = new AbortController();
      const originalTimeout = AbortSignal.timeout;
      t.mock.method(AbortSignal,'timeout',ms => ms === 15000 ? timeout.signal : originalTimeout(ms));
      t.mock.method(global,'fetch',async (url, options) => {
        if (url === 'http://127.0.0.1:8888/search') {
          lookups++;
          if (label === 'timed out') {
            timeout.abort(new DOMException('Search timeout','TimeoutError'));
            assert.ok(options.signal.aborted);
          }
          return getResponse();
        }
        if (url.endsWith('/show')) return Response.json(info);
        assert.equal(url,'http://127.0.0.1:11434/api/chat');
        const request = JSON.parse(options.body);
        if (request.tools[0]?.function.name === 'lookup_web') {
          return Response.json({message:{tool_calls:[{function:{name:'lookup_web',arguments:{query:'Ollama release'}}}]},done:true});
        }
        assert.match(request.messages.at(-1).content,/no usable results/);
        finalAnswers++;
        return Response.json({message:{content:'Local answer'},done:true});
      });
      const chat = new ChatSession({local:selected,chatModel:selected,reply:replyLocal}, () => {});
      assert.ok(chat.setAccess({web:true}));
      assert.ok(chat.send(draft,'low'));
      await new Promise(setImmediate);
      const entry = chat.entries.at(-1);
      assert.equal(lookups,1);
      assert.equal(entry.references,undefined);
      if (outcome === 'empty') {
        assert.equal(finalAnswers,1);
        assert.equal(entry.status,'completed');
        assert.match(entry.searchNotice,/no usable results/);
      } else {
        assert.equal(finalAnswers,0);
        assert.equal(entry.status,'failed');
        assert.match(entry.error,/SearXNG is unavailable.*turn off Web search/);
      }
    });
  }
});

test('the public lookup rejects malformed, multiple and overlong calls before dispatch', async t => {
  const lookup = query => ({function:{name:'lookup_web',arguments:{query}}});
  const cases = [
    [], [lookup(null)], [lookup(' ')], [lookup('first\nsecond')], [lookup('a'.repeat(513))],
    [lookup('a'), lookup('b')], [{function:{name:'lookup_web',arguments:'{"query":"a"}'}}],
    [{function:{name:'lookup_web',arguments:{query:'a',extra:'private'}}}],
    [{function:{name:'local_time',arguments:{}}}],
  ];
  for (const calls of cases) {
    await t.test(JSON.stringify(calls).slice(0, 85), async t => {
      let rounds = 0;
      const outcomes = [];
      const research = new Research({web:true},undefined,()=>true,assert.fail,
        (tool,outcome) => outcomes.push([tool,outcome]));
      research.localSearchDraft = 'Search the web for Ollama release notes';
      t.mock.method(global,'fetch',async (url, options) => {
        if (url.endsWith('/show')) return Response.json(info);
        assert.equal(url,'http://127.0.0.1:11434/api/chat');
        if (!rounds++) return Response.json({message:{tool_calls:calls},done:true});
        assert.match(JSON.parse(options.body).messages[0].content, /search did not run/i);
        return Response.json({message:{content:'Local evidence only'},done:true});
      });
      assert.equal(await replyLocal({tag:qwenProfiles.research}, [], 'low', new AbortController().signal,
        () => {}, research, 'balanced'), 'Local evidence only');
      assert.deepEqual(outcomes,[['lookup_web','rejected']]);
    });
  }
});

test('Guide asks for a final answer after eight rounds and blocks further tools', async t => {
  const requests = [];
  const tool = {message:{tool_calls:[{function:{name:'local_time',arguments:{}}}]},done:true};
  /** @type {object} */
  let final = {message:{content:'Findings'},done:true};
  t.mock.method(global, 'fetch', async (url, options) => {
    if (url.endsWith('/show')) return Response.json(info);
    requests.push(JSON.parse(options.body));
    return Response.json(requests.length <= 8 ? tool : final);
  });
  const model = {tag,id:'ollama/' + tag,efforts:['low']};
  const failures = [];
  const chat = new ChatSession({local:model,chatModel:model,reply:replyLocal}, () => {}, undefined,
    (_reason, _attempt, details) => failures.push(details));
  async function send() {
    requests.length = 0;
    assert.ok(chat.send('Check the time','low'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.length,9);
    assert.ok(requests.slice(0,8).every(r => r.tools.length));
    assert.deepEqual(requests[8].tools,[]);
    assert.equal(requests[8].messages.filter(m => m.role === 'tool').length,8);
    assert.match(requests[8].messages.at(-1).content,/Answer my original request/);
    return chat.entries.at(-1);
  }
  assert.equal((await send()).reply,'Findings');
  final = tool;
  assert.match((await send()).error,/research limit/);
  final = {error:'private server details'};
  assert.doesNotMatch((await send()).error,/research limit|private/);
  assert.deepEqual(failures,[{code:'ollama_round_limit'},{code:'ollama_stream_error'}]);
});

test('cancelling search or streaming drops late evidence and lets the next send start fresh', async t => {
  const draft = 'Search the web for synthetic Ollama release notes.';
  const selected = {tag:qwenProfiles.guide,id:'ollama/' + qwenProfiles.guide,automatic:true,efforts:['low']};
  const chat = new ChatSession({local:selected,chatModel:selected,reply:replyLocal}, () => {});
  const query = {function:{name:'lookup_web',arguments:{query:'synthetic Ollama release notes'}}};
  const result = {results:[{url:'https://example.org/cancelled-lookup',content:'CANCELLED_SNIPPET'}]};
  let lookups = 0;
  /** @type {(response:Response) => void} */
  let finishLookup = () => assert.fail('Lookup did not start');
  /** @type {AbortSignal | undefined} */
  let lookupSignal;
  /** @type {ReadableStreamDefaultController<Uint8Array> | undefined} */
  let stream;
  let stage = 'lookup';
  const record = text => new TextEncoder().encode(text + '\n');
  t.mock.method(global,'fetch',async (url, options) => {
    if (url === 'http://127.0.0.1:8888/search') {
      lookups++;
      lookupSignal = options.signal;
      if (stage === 'lookup') return new Promise(resolve => { finishLookup = resolve; });
      assert.equal(stage,'stream');
      return Response.json(result);
    }
    if (url.endsWith('/show')) return Response.json(info);
    assert.equal(url,'http://127.0.0.1:11434/api/chat');
    const request = JSON.parse(options.body);
    if (request.tools[0]?.function.name === 'lookup_web') {
      return Response.json({message:{tool_calls:[query]},done:true});
    }
    if (stage === 'stream') {
      return new Response(new ReadableStream({
        start(controller) {
          stream = controller;
          controller.enqueue(record('{"message":{"content":"Partial answer"}}'));
        },
      }));
    }
    assert.equal(stage,'retry');
    assert.doesNotMatch(JSON.stringify(request.messages),/CANCELLED_SNIPPET|Partial answer|late content|cancelled-lookup/);
    return new Response('{"message":{"content":"Fresh answer"},"done":true}\n{"message":{"content":"late content"}}\n');
  });
  assert.ok(chat.setAccess({web:true}));
  assert.ok(chat.send(draft,'low'));
  await new Promise(setImmediate);
  assert.equal(lookups,1);
  chat.stop();
  assert.ok(lookupSignal?.aborted);
  finishLookup(Response.json(result));
  await new Promise(setImmediate);
  assert.equal(chat.entries[0].status,'interrupted');
  assert.equal(chat.entries[0].reply,'');
  assert.equal(chat.entries[0].references,undefined);

  stage = 'stream';
  assert.ok(chat.send(draft,'low'));
  await new Promise(setImmediate);
  assert.equal(lookups,2);
  assert.equal(chat.entries[1].reply,'Partial answer');
  assert.equal(chat.entries[1].references.length,1);
  chat.stop();
  assert.ok(stream);
  stream.enqueue(record('{"message":{"content":"late content"},"done":true}'));
  stream.close();
  await new Promise(setImmediate);
  assert.equal(chat.entries[1].status,'interrupted');
  assert.equal(chat.entries[1].reply,'Partial answer');
  assert.equal(chat.entries[1].references,undefined);

  stage = 'retry';
  assert.ok(chat.setAccess({web:false}));
  assert.ok(chat.send(draft,'low'));
  await new Promise(setImmediate);
  assert.equal(lookups,2);
  assert.equal(chat.entries[2].status,'completed');
  assert.equal(chat.entries[2].reply,'Fresh answer');
  assert.equal(chat.entries[2].references,undefined);
});

test('an interrupted Ollama stream remains continuable without running a lookup', async t => {
  const tag = qwenProfiles.research;
  const selected = {tag:qwenProfiles.guide,id:'ollama/' + qwenProfiles.guide,automatic:true,efforts:['low']};
  let attempts = 0;
  t.mock.method(global,'fetch',async (url, options) => {
    if (url.endsWith('/show')) return Response.json(info);
    assert.equal(url,'http://127.0.0.1:11434/api/chat');
    const request = JSON.parse(options.body);
    assert.equal(request.model,tag);
    assert.ok(request.tools.every(tool => tool.function.name !== 'lookup_web'));
    if (!attempts++) return new Response('{"message":{"content":"First"}}\n');
    assert.match(request.messages.at(-1).content,/Continue your interrupted answer/);
    return Response.json({message:{content:' and last'},done:true});
  });
  const chat = new ChatSession({local:selected,chatModel:selected,reply:replyLocal}, () => {});
  assert.ok(chat.send('Search the web for a public release.','low'));
  await new Promise(setImmediate);
  assert.equal(chat.entries[0].status,'failed');
  assert.match(chat.entries[0].error,/Continue the partial reply/);
  assert.ok(chat.setAccess({web:true}));
  assert.ok(chat.continueReply({continuationId:chat.continuationId,modelId:selected.id,effort:'low'}));
  await new Promise(setImmediate);
  assert.equal(chat.entries[0].status,'completed');
  assert.equal(chat.entries[0].reply,'First and last');
  assert.equal(attempts,2);
});
