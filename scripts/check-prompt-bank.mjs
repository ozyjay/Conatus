import { checkPromptBank } from '../src/assessment/prompt-bank.mjs';

console.log(JSON.stringify(await checkPromptBank(), null, 2));
